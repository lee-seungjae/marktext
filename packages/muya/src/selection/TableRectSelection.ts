import type Table from '../block/gfm/table';
import type TableBodyCell from '../block/gfm/table/cell';
import type { Muya } from '../muya';
import type { ITableState } from '../state/types';
import type { Nullable } from '../types';
import type { ITableRectSelection } from './types';
import { CLASS_NAMES, isOsx } from '../config';
import { isMouseEvent } from '../utils';
import { getBlock } from '../utils/dom';
import { tableEditCommands } from './tableEdit';
import { SelectionType } from './types';

const SELECTED_CLASS = CLASS_NAMES.MU_TABLE_CELL_SELECTED;
const BORDER_TOP_CLASS = CLASS_NAMES.MU_TABLE_CELL_BORDER_TOP;
const BORDER_RIGHT_CLASS = CLASS_NAMES.MU_TABLE_CELL_BORDER_RIGHT;
const BORDER_BOTTOM_CLASS = CLASS_NAMES.MU_TABLE_CELL_BORDER_BOTTOM;
const BORDER_LEFT_CLASS = CLASS_NAMES.MU_TABLE_CELL_BORDER_LEFT;

interface ICellPosition {
    cell: TableBodyCell;
    row: number;
    column: number;
}

class TableRectSelection {
    private _table: Nullable<Table> = null;
    private _anchor: Nullable<ICellPosition> = null;
    private _focus: Nullable<ICellPosition> = null;
    private _isSelecting = false;
    private _keyboardOffset: number | null = null;
    private _dragEventIds: string[] = [];

    static create(muya: Muya): TableRectSelection {
        const instance = new TableRectSelection(muya);
        instance._attach();

        return instance;
    }

    constructor(private _muya: Muya) {}

    get hasSelection(): boolean {
        return this._isSelecting && this._table != null && this._anchor != null && this._focus != null;
    }

    setSelection(selection: ITableRectSelection): void {
        this._keyboardOffset = null;
        const { anchor, focus } = selection;
        const { table, anchorCell, focusCell } = selection.context;
        this._table = table;
        this._anchor = {
            cell: anchorCell,
            ...anchor,
        };
        this._focus = {
            cell: focusCell,
            ...focus,
        };
        this._isSelecting = true;
        this._freezeNativeSelection();
        this._renderHighlight();
    }

    private _notify(): void {
        const { selection } = this._muya.editor;
        if (!this.hasSelection) {
            selection.syncTableSelection(null);
            return;
        }

        const { row: anchorRow, column: anchorColumn } = this._anchor!;
        const { row: focusRow, column: focusColumn } = this._focus!;
        selection.syncTableSelection({
            kind: SelectionType.TABLE,
            tablePath: [...this._table!.path],
            anchor: {
                row: anchorRow,
                column: anchorColumn,
            },
            focus: {
                row: focusRow,
                column: focusColumn,
            },
        });
    }

    isSingleCellSelected(): boolean {
        return this.hasSelection && this._anchor!.cell === this._focus!.cell;
    }

    // A rectangle has no live caret. Use reading order regardless of drag direction.
    enterCell(last = false) {
        if (!this.hasSelection || !this._anchor || !this._focus)
            return;
        const edge = last ? Math.max : Math.min;
        const row = edge(this._anchor.row, this._focus.row);
        const column = edge(this._anchor.column, this._focus.column);
        const content = this._table?.cellAt(row, column)?.firstChild;
        if (!content?.isContent())
            return;
        this.clear();
        content.setCursor(0, 0, true);
        return content;
    }

    replaceSingleCell(text: string): void {
        if (!this.isSingleCellSelected() || !text)
            return;
        const content = this._anchor!.cell.firstChild;
        if (!content?.isContent())
            return;
        this.clear();
        content.text = text;
        content.setCursor(text.length, text.length, true);
    }

    isWholeTableSelected(): boolean {
        if (!this.hasSelection)
            return false;

        const minRow = Math.min(this._anchor!.row, this._focus!.row);
        const maxRow = Math.max(this._anchor!.row, this._focus!.row);
        const minColumn = Math.min(this._anchor!.column, this._focus!.column);
        const maxColumn = Math.max(this._anchor!.column, this._focus!.column);

        return (
            minRow === 0
            && minColumn === 0
            && maxRow === this._table!.rowCount - 1
            && maxColumn === this._table!.columnCount - 1
        );
    }

    selectTable(table: Table): void {
        this.clear();

        const anchorCell = table.cellAt(0, 0);
        const focusCell = table.cellAt(table.rowCount - 1, table.columnCount - 1);
        if (anchorCell == null || focusCell == null)
            return;

        this._table = table;
        this._anchor = {
            cell: anchorCell,
            row: anchorCell.rowOffset,
            column: anchorCell.columnOffset,
        };
        this._focus = {
            cell: focusCell,
            row: focusCell.rowOffset,
            column: focusCell.columnOffset,
        };
        this._isSelecting = true;
        this._freezeNativeSelection();
        this._renderHighlight();
    }

    selectWholeTable(): void {
        const table = this._table;
        if (table)
            this.selectTable(table);
    }

    selectSingleCell(cell: TableBodyCell): void {
        this.clear();

        this._table = cell.table;
        const position: ICellPosition = {
            cell,
            row: cell.rowOffset,
            column: cell.columnOffset,
        };
        this._anchor = position;
        this._focus = position;
        this._isSelecting = true;
        this._freezeNativeSelection();
        this._renderHighlight();
    }

    // Only a rectangle extended from a text caret has an insertion point.
    // Do not overwrite any selected cells when typing resumes there.
    resumeKeyboardCaret(): boolean {
        if (this._keyboardOffset == null || !this.hasSelection || this.isSingleCellSelected())
            return false;
        const content = this._anchor?.cell.firstChild;
        if (!content?.isContent())
            return false;
        const offset = Math.min(this._keyboardOffset, content.text.length);
        this.clear();
        content.setCursor(offset, offset, true);
        return true;
    }

    extendByKey(event: KeyboardEvent): boolean {
        if (!event.shiftKey || !this._muya.options.githubFormatting)
            return false;
        const text = this.hasSelection ? null : this._muya.editor.selection.getTextSelection();
        const cell = this._focus?.cell ?? (text?.anchor.block.closestBlock('table.cell') as Nullable<TableBodyCell>);
        if (!cell || (text && !text.isSelectionInSameBlock))
            return false;

        const { table, rowOffset: row, columnOffset: column } = cell;
        const { key, ctrlKey, metaKey } = event;
        let r = row;
        let c = column;
        if ((ctrlKey || metaKey) && (key === 'Home' || key === 'End')) {
            r = key === 'Home' ? 0 : table.rowCount - 1;
            c = key === 'Home' ? 0 : table.columnCount - 1;
        }
        else if (key === 'ArrowDown' || key === 'ArrowUp') {
            r += key === 'ArrowDown' ? 1 : -1;
        }
        else if (key === 'ArrowLeft' || key === 'ArrowRight') {
            const left = key === 'ArrowLeft';
            if (text && text.focus.offset !== (left ? 0 : text.focus.block.text.length))
                return false;
            c += left ? -1 : 1;
        }
        else {
            return false;
        }

        const target = table.cellAt(Math.max(0, Math.min(r, table.rowCount - 1)), Math.max(0, Math.min(c, table.columnCount - 1)));
        if (!target)
            return false;
        if (target === cell && text && (key === 'ArrowLeft' || key === 'ArrowRight'))
            return true;
        if (text?.isCollapsed && key.startsWith('Arrow'))
            this._keyboardOffset = text.anchor.offset;
        this._table = table;
        this._anchor ??= { cell, row, column };
        this._focus = { cell: target, row: target.rowOffset, column: target.columnOffset };
        this._isSelecting = true;
        this._freezeNativeSelection();
        this._renderHighlight();
        // With no native range Chromium can start IME in the first paragraph
        // before compositionstart restores the offset in a formatted cell.
        // Keep the model selection rectangular and park only the native caret.
        const content = this._anchor.cell.firstChild?.domNode;
        if (content && this._keyboardOffset != null && !this.isSingleCellSelected())
            content.ownerDocument.getSelection()?.collapse(content, 0);
        return true;
    }

    prepareEditCommands(target: EventTarget | null) {
        const position = this._cellPosition(target);
        if (!position || this._muya.isReadOnly || !this._muya.isBlockInDocument(position.cell))
            return [];

        const { cell, row, column } = position;
        if (this.hasSelection) {
            const selection = this._muya.getSelection();
            if (selection?.kind === SelectionType.TABLE && selection.context.table === cell.table) {
                const { range } = selection.context;
                if (row >= range.startRow && row <= range.endRow && column >= range.startColumn && column <= range.endColumn)
                    return tableEditCommands(this._muya, cell, range);
            }
            this.clear();
            cell.firstContentInDescendant()?.setCursor(0, 0, true);
        }
        return tableEditCommands(this._muya, cell, {
            startRow: row,
            endRow: row,
            startColumn: column,
            endColumn: column,
        });
    }

    private _attach(): void {
        const { eventCenter, domNode } = this._muya;
        eventCenter.attachDOMEvent(domNode, 'mousedown', this._onMouseDown);
    }

    private _onMouseDown = (event: Event): void => {
        if (!isMouseEvent(event) || event.button === 2 || (isOsx && event.ctrlKey))
            return;

        // A fresh interaction exits the frozen rectangle so caret editing can resume.
        this.clear();

        const position = this._cellPosition(event.target);
        if (position == null)
            return;

        this._table = position.cell.table;
        this._anchor = position;
        this._focus = position;
        this._isSelecting = false;

        const { eventCenter } = this._muya;
        this._dragEventIds.push(
            eventCenter.attachDOMEvent(document, 'mousemove', this._onMouseMove),
            eventCenter.attachDOMEvent(document, 'mouseup', this._onMouseUp),
        );
    };

    private _onMouseMove = (event: Event): void => {
        if (!isMouseEvent(event) || this._anchor == null || this._table == null)
            return;

        let position = this._cellPosition(event.target);
        const outside = this._muya.options.githubFormatting && position?.cell.table !== this._table;
        if (outside) {
            const bounds = this._table.domNode?.querySelector('table')?.getBoundingClientRect();
            if (bounds?.height) {
                const x = Math.max(bounds.left + 2, Math.min(event.clientX, bounds.right - 2));
                const y = Math.max(bounds.top + 2, Math.min(event.clientY, bounds.bottom - 2));
                position = this._cellPosition(document.elementFromPoint(x, y)) ?? this._focus;
            }
        }
        const overSameTable
            = position != null && position.cell.table === this._table;

        // Begin selecting only once the pointer leaves the anchor cell — within
        // a single cell the user is just placing/extending a text caret.
        if (
            overSameTable
            && (outside || position?.cell !== this._anchor.cell)
            && !this._isSelecting
        ) {
            this._isSelecting = true;
            this._freezeNativeSelection();
        }

        if (!this._isSelecting)
            return;

        this._suppressNativeRange();

        // Outside GitHub mode a release outside the table cancels the drag.
        this._focus = overSameTable ? position : null;
        this._renderHighlight();
    };

    private _onMouseUp = (): void => {
        this._detachDragEvents();

        if (!this._isSelecting || this._focus == null)
            this.clear();
        this._muya.editor.selection.flush();
    };

    private _freezeNativeSelection(): void {
        document.getSelection()?.removeAllRanges();
        this._muya.domNode.focus();
        this._muya.editor.activeContentBlock = null;
    }

    private _suppressNativeRange(): void {
        document.getSelection()?.removeAllRanges();
    }

    private _detachDragEvents(): void {
        const { eventCenter } = this._muya;
        for (const id of this._dragEventIds)
            eventCenter.detachDOMEvent(id);

        this._dragEventIds = [];
    }

    private _cellPosition(target: EventTarget | null): Nullable<ICellPosition> {
        if (!(target instanceof Element))
            return null;

        const cellDom = target.closest('td.mu-table-cell');
        if (cellDom == null)
            return null;

        const block = getBlock(cellDom);
        if (block == null || block.blockName !== 'table.cell')
            return null;

        const cell = block as TableBodyCell;

        return {
            cell,
            row: cell.rowOffset,
            column: cell.columnOffset,
        };
    }

    private _renderHighlight(): void {
        this._clearHighlight();
        this._notify();
        if (this._table == null || this._anchor == null || this._focus == null)
            return;

        const minRow = Math.min(this._anchor.row, this._focus.row);
        const maxRow = Math.max(this._anchor.row, this._focus.row);
        const minColumn = Math.min(this._anchor.column, this._focus.column);
        const maxColumn = Math.max(this._anchor.column, this._focus.column);

        for (let r = minRow; r <= maxRow; r++) {
            for (let c = minColumn; c <= maxColumn; c++) {
                const classList = this._table.cellAt(r, c)?.domNode?.classList;
                if (classList == null)
                    continue;

                classList.add(SELECTED_CLASS);
                if (r === minRow)
                    classList.add(BORDER_TOP_CLASS);
                if (c === maxColumn)
                    classList.add(BORDER_RIGHT_CLASS);
                if (r === maxRow)
                    classList.add(BORDER_BOTTOM_CLASS);
                if (c === minColumn)
                    classList.add(BORDER_LEFT_CLASS);
            }
        }
    }

    private _clearHighlight(): void {
        const dom = this._table?.domNode;
        if (dom == null)
            return;

        for (const cell of dom.querySelectorAll(`.${SELECTED_CLASS}`)) {
            cell.classList.remove(
                SELECTED_CLASS,
                BORDER_TOP_CLASS,
                BORDER_RIGHT_CLASS,
                BORDER_BOTTOM_CLASS,
                BORDER_LEFT_CLASS,
            );
        }
    }

    // Selected sub-table, or null without a frozen selection.
    getStateForCopy(): Nullable<ITableState> {
        if (!this.hasSelection)
            return null;

        return this._table!.getSubTableState(
            this._anchor!.row,
            this._anchor!.column,
            this._focus!.row,
            this._focus!.column,
        );
    }

    // Clear text while keeping the rectangle selected. Return whether any cell changed
    // so keyboard deletion can remove structure only on a subsequent press.
    emptySelectedCells(): boolean {
        if (!this.hasSelection)
            return false;

        const minRow = Math.min(this._anchor!.row, this._focus!.row);
        const maxRow = Math.max(this._anchor!.row, this._focus!.row);
        const minColumn = Math.min(this._anchor!.column, this._focus!.column);
        const maxColumn = Math.max(this._anchor!.column, this._focus!.column);

        let hadContent = false;
        for (let r = minRow; r <= maxRow; r++) {
            for (let c = minColumn; c <= maxColumn; c++) {
                const content = this._table!.cellAt(r, c)?.firstChild;
                if (content && content.isContent() && content.text !== '') {
                    hadContent = true;
                    content.text = '';
                    // The text setter does not refresh non-anchor cells' DOM.
                    content.update();
                }
            }
        }

        return hadContent;
    }

    clearSelectedCells(): void {
        if (!this.hasSelection)
            return;

        const anchorContent = this._anchor!.cell.firstChild;
        this.emptySelectedCells();
        this.clear();
        if (anchorContent && anchorContent.isContent())
            anchorContent.setCursor(0, 0, true);
    }

    clear(): void {
        this._detachDragEvents();
        this._clearHighlight();
        this._keyboardOffset = null;
        this._table = null;
        this._anchor = null;
        this._focus = null;
        this._isSelecting = false;
        this._notify();
    }
}

export default TableRectSelection;
