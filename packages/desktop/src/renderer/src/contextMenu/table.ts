import type { ITableEditCommand, Muya } from '@muyajs/core'

interface TableMenu {
  request: number
  documentId: string
  commands: ITableEditCommand[]
}

export const registerTableContextMenu = (muya: Muya, activeDocument: () => string | null) => {
  const ipc = window.electron.ipcRenderer
  const table = muya.editor.selection.table
  let pending: TableMenu | null = null
  let target: Element | null = null

  // Electron's native menu event has spelling suggestions but no DOM target.
  const capture = (event: MouseEvent) => {
    pending = null
    target = event.target instanceof Element && muya.domNode.contains(event.target) ? event.target : null
  }
  document.addEventListener('contextmenu', capture, true)
  const offRequest = ipc.on('mt::cm-table-request', (_, request) => {
    const documentId = activeDocument()
    const element = target
    target = null
    if (documentId && element) {
      const commands = table.prepareEditCommands(element)
      if (commands.length) {
        pending = { request, documentId, commands }
        ipc.send('mt::cm-table-items', request, {
          hasSelection: table.hasSelection,
          items: commands.map(({ id, label, enabled }) => ({ id, label, enabled }))
        })
        return
      }
    }
    ipc.send('mt::cm-table-items', request, null)
  })
  const offAction = ipc.on('mt::cm-table-action', (_, request, id) => {
    if (!pending || pending.request !== request) return
    const { documentId, commands } = pending
    pending = null
    if (id && documentId === activeDocument()) commands.find(command => command.id === id)?.execute()
  })
  return () => {
    document.removeEventListener('contextmenu', capture, true)
    offRequest()
    offAction()
  }
}
