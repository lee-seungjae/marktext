<template>
  <Teleport to="body">
    <div
      ref="menu"
      class="application-menu"
      role="menu"
      :aria-label="t('titleBar.applicationMenu')"
      @keydown.stop="onKeydown"
    >
      <button
        v-for="(item, index) in items"
        :key="item.id"
        type="button"
        role="menuitem"
        tabindex="-1"
        aria-haspopup="menu"
        :aria-expanded="expanded === item.id"
        :class="{ selected: expanded === item.id }"
        :disabled="!item.enabled"
        @focus="emit('focusItem', item.id)"
        @pointermove="focusItem(index)"
        @click="openSubmenu(index)"
      >
        {{ item.label }}
        <ArrowRight aria-hidden="true" />
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowRight } from '@element-plus/icons-vue'
import type { ApplicationMenuEntry, ApplicationMenuId } from '@shared/types/menu'

const props = defineProps<{ focusId: ApplicationMenuId }>()
const emit = defineEmits<{ close: []; focusItem: [id: ApplicationMenuId] }>()
const { t } = useI18n()
const menu = useTemplateRef<HTMLDivElement>('menu')
const items = shallowRef<ApplicationMenuEntry[]>()
const expanded = ref<ApplicationMenuId | null>(null)
const previousFocus = document.activeElement

const close = () => emit('close')
const restoreFocus = () => {
  if (menu.value?.contains(document.activeElement) && previousFocus instanceof HTMLElement) {
    previousFocus.focus({ preventScroll: true })
  }
}

const focusItem = (index: number) => {
  if (expanded.value || !items.value?.[index]?.enabled) return
  const button = menu.value?.children[index]
  if (button instanceof HTMLElement) button.focus()
}

watch([items, () => props.focusId], () => {
  if (!items.value) return
  const index = items.value.findIndex(item => item.id === props.focusId && item.enabled)
  if (index < 0) close()
  else focusItem(index)
}, { flush: 'post' })

const openSubmenu = async(index: number) => {
  const item = items.value?.[index]
  const button = menu.value?.children[index]
  if (!button || !item?.enabled || expanded.value) return
  const { right, top } = button.getBoundingClientRect()
  expanded.value = item.id
  // Native edit actions apply to the previously focused editor or input.
  restoreFocus()
  try {
    await window.electron.ipcRenderer.invoke('mt::menu::popup-submenu', item.id, { x: right, y: top })
  } catch (error) {
    console.error('Failed to open application submenu', error)
  } finally {
    close()
  }
}

const onKeydown = (event: KeyboardEvent) => {
  if (!menu.value || expanded.value || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  const buttons = Array.from(menu.value.querySelectorAll<HTMLButtonElement>('button:enabled'))
  const index = buttons.findIndex(button => button === event.target)
  if (index < 0) return
  event.preventDefault()
  switch (event.key) {
    case 'ArrowDown':
      buttons[(index + 1) % buttons.length].focus()
      break
    case 'ArrowUp':
      buttons[(index + buttons.length - 1) % buttons.length].focus()
      break
    case 'Home':
      buttons[0].focus()
      break
    case 'End':
      buttons[buttons.length - 1].focus()
      break
    case 'ArrowRight':
    case 'Enter':
    case ' ':
      if (!event.repeat) buttons[index].click()
      break
    case 'Tab':
    case 'ArrowLeft':
    case 'Escape':
      close()
  }
}

const outside = (event: Event) => {
  if (!expanded.value && !menu.value?.contains(event.target as Node)) close()
}

onMounted(async() => {
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('focusin', outside, true)
  window.addEventListener('blur', close)
  try {
    items.value = await window.electron.ipcRenderer.invoke('mt::menu::application-items')
  } catch (error) {
    console.error('Failed to load application menu', error)
    close()
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('focusin', outside, true)
  window.removeEventListener('blur', close)
  restoreFocus()
})
</script>

<style scoped>
.application-menu {
  position: fixed;
  z-index: 10000;
  top: 20px;
  left: 23px;
  min-width: 128px;
  max-height: calc(100vh - 28px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px 0;
  border-radius: 14px;
  background: var(--floatBgColor);
  color: var(--sideBarTitleColor);
  box-shadow: 0 6px 18px rgb(0 0 0 / 22%);
  -webkit-app-region: no-drag;
}
.application-menu:empty {
  display: none;
}
.application-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  width: 100%;
  height: 32px;
  padding: 0 24px;
  border: none;
  background: transparent;
  color: inherit;
  font: 14px 'Segoe UI', 'Malgun Gothic', sans-serif;
  white-space: nowrap;
}
.application-menu button:focus,
.application-menu button.selected {
  background: color-mix(in srgb, currentColor 7%, var(--floatBgColor));
}
@media (forced-colors: active) {
  .application-menu button:focus,
  .application-menu button.selected {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
.application-menu button:disabled {
  opacity: 0.45;
}
.application-menu svg {
  width: 14px;
  height: 14px;
  opacity: 0.65;
}
</style>
