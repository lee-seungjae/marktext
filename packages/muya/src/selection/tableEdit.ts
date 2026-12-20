import type TableBodyCell from '../block/gfm/table/cell';
import type { Muya } from '../muya';
import type { ITableSelectionRange } from './types';
import { SelectionType } from './types';

export interface ITableEditCommand {
    id: string;
    label: string;
    enabled: boolean;
    execute: () => void;
}

export function tableEditCommands(muya: Muya, cell: TableBodyCell, range: ITableSelectionRange): ITableEditCommand[] {
    const { table } = cell;
    const { startRow, endRow, startColumn, endColumn } = range;
    const rows = endRow - startRow + 1;
    const columns = endColumn - startColumn + 1;
    const { rowCount, columnCount } = table;
    const first = table.cellAt(startRow, startColumn);
    const last = table.cellAt(endRow, endColumn);

    const command = (
        id: string,
        label: string,
        count: number,
        edit: () => void,
        enabled = true,
    ): ITableEditCommand => ({
        id,
        label: muya.i18n.t(label) + (count > 1 ? ` (×${count})` : ''),
        enabled,
        execute() {
            // A native menu can outlive the document or the cells it was opened on.
            if (!enabled || muya.isReadOnly || !muya.isBlockInDocument(table)
                || table.rowCount !== rowCount || table.columnCount !== columnCount
                || table.cellAt(startRow, startColumn) !== first || table.cellAt(endRow, endColumn) !== last) {
                return;
            }

            muya.transact(edit);
        },
    });

    const resize = (count: number, change: () => void, row: number, column: number) => () => {
        muya.editor.selection.table.clear();
        for (let i = 0; i < count; i++)
            change();

        table.cellAt(Math.min(row, table.rowCount - 1), Math.min(column, table.columnCount - 1))
            ?.firstContentInDescendant()
            ?.setCursor(0, 0, true);
    };

    const clear = () => {
        const selected = muya.setSelection({
            kind: SelectionType.TABLE,
            tablePath: table.path,
            anchor: { row: startRow, column: startColumn },
            focus: { row: endRow, column: endColumn },
        });
        if (selected)
            muya.editor.selection.table.clearSelectedCells();
    };

    const editRows = (change: (index: number) => void, index = startRow) =>
        resize(rows, () => change(index), index, startColumn);
    const editColumns = (change: (index: number) => void, index = startColumn) =>
        resize(columns, () => change(index), startRow, index);

    return [
        command('insertRowAbove', 'Insert Row Above', rows, editRows(index => table.insertRow(index))),
        command('insertRowBelow', 'Insert Row Below', rows, editRows(index => table.insertRow(index), endRow + 1)),
        command('removeRow', 'Remove Row', rows, editRows(index => table.removeRow(index)), rows < rowCount),
        command('insertColumnLeft', 'Insert Column Left', columns, editColumns(index => table.insertColumn(index))),
        command('insertColumnRight', 'Insert Column Right', columns, editColumns(index => table.insertColumn(index), endColumn + 1)),
        command('removeColumn', 'Remove Column', columns, editColumns(index => table.removeColumn(index)), columns < columnCount),
        command('clearCells', 'Clear Cell Contents', rows * columns, clear),
    ];
}
