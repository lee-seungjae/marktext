import { ipcMain } from 'electron'
import type { PlantumlFetchResult } from '@shared/types/ipc'

export const registerDiagramHandlers = (): void => {
  // Keep older renderer requests local even if a profile still contains a server URL.
  ipcMain.handle('mt::diagram::fetch-plantuml', (): PlantumlFetchResult => ({
    ok: false,
    error: 'Invalid PlantUML request'
  }))
}
