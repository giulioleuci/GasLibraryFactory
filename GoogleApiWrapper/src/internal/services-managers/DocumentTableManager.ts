import type {
  DocumentTableFacade,
  TableOptions,
  DocumentOperation,
  TableSummary
} from './DocumentContracts.js';
/**
 * @file GoogleApiWrapper/src/services/managers/DocumentTableManager.js
 * @description Specialized manager for Google Documents table operations.
 * Handles both Advanced API and Standard DocumentApp API operations.
 */

import { TextStyleMapper } from './TextStyleMapper.js';

export class DocumentTableManager {
  declare facade: DocumentTableFacade;
  declare _logger: DocumentTableFacade['_logger'];
  declare _cache: unknown;
  declare _utils: unknown;
  declare _exceptionService: unknown;

  /**
   * Creates a new DocumentTableManager instance.
   * @param {DocumentService} facade - The DocumentService facade
   */
  constructor(facade: DocumentTableFacade) {
    this.facade = facade;
    this._logger = facade._logger;
    this._cache = facade._cache;
    this._utils = facade._utils;
    this._exceptionService = facade._exceptionService;
  }

  /**
   * @description Retrieves metadata for all tables in a document via Advanced Docs API.
   * @param {string} documentId Target document identifier.
   * @returns {Object[]} Collection of table summaries {startIndex, endIndex, tableIndex, rows, columns}.
   */
  getDocumentTables(documentId: string) {
    try {
      const doc = this.facade._executeWithRetry!(
        () => Docs!.Documents!.get(documentId),
        { documentId },
        3
      );

      const tables: TableSummary[] = [];
      let tableIndex = 0;

      // Parse body content to find tables
      if (doc.body && doc.body.content) {
        doc.body.content.forEach((element) => {
          if (element.table) {
            tables.push({
              startIndex: element.startIndex,
              endIndex: element.endIndex,
              tableIndex: tableIndex++,
              rows: element.table.tableRows ? element.table.tableRows.length : 0,
              columns: element.table.columns || 0
            });
          }
        });
      }

      this._logger.debug(`Found ${tables.length} tables in document ${documentId}`);
      return tables;
    } catch (error) {
      this._logger.error(`Failed to get document tables: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Retrieves detailed structural metadata for a specific table via Advanced Docs API.
   * @param {string} documentId Target document identifier.
   * @param {number} tableIndex Zero-based sequence index.
   * @returns {Object} Table structure {startIndex, endIndex, rows: Array<{startIndex, endIndex, rowIndex, cells: Array<{startIndex, endIndex, cellIndex}>}>}.
   * @throws {Error} If index is out of bounds.
   */
  getTableStructure(documentId: string, tableIndex: number) {
    try {
      const tables = this.facade.getDocumentTables!(documentId);

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds (found ${tables.length} tables)`);
      }

      const doc = this.facade._executeWithRetry!(
        () => Docs!.Documents!.get(documentId),
        { documentId },
        3
      );

      // Find the table element in the document structure
      let currentTableIndex = 0;
      for (const element of doc.body!.content!) {
        if (element.table && currentTableIndex === tableIndex) {
          return {
            startIndex: element.startIndex,
            endIndex: element.endIndex,
            rows: element.table.tableRows!.map((row, rowIndex) => ({
              startIndex: row.startIndex,
              endIndex: row.endIndex,
              rowIndex: rowIndex,
              cells: row.tableCells!.map((cell, cellIndex) => ({
                startIndex: cell.startIndex,
                endIndex: cell.endIndex,
                cellIndex: cellIndex
              }))
            }))
          };
        }
        if (element.table) {
          currentTableIndex++;
        }
      }

      throw new Error(`Table ${tableIndex} not found in document structure`);
    } catch (error) {
      this._logger.error(`Failed to get table structure: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Retrieves all cell text from a table via standard DocumentApp API.
   * @param {string} documentId Target document identifier.
   * @param {number} [tableIndex=0] Zero-based sequence index.
   * @returns {Object} Table data {tableIndex, numRows, numColumns, data: unknown[][]}.
   */
  getTableData(documentId: string, tableIndex: number = 0) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds (found ${tables.length} tables)`);
      }

      return this._readTable(tables[tableIndex], tableIndex);
    } catch (error) {
      this._logger.error(`Failed to get table data: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Retrieves a table's cell text selected by its label: the text of the nearest
   * non-empty paragraph preceding the table (trimmed, case-insensitive exact match). First match wins.
   * @param {string} documentId Target document identifier.
   * @param {string} label Text of the paragraph that introduces the table.
   * @returns {Object} Table data {tableIndex, numRows, numColumns, data: unknown[][]}.
   * @throws {Error} If no table is preceded by `label`.
   */
  getTableDataByLabel(documentId: string, label: string) {
    try {
      const body = this.facade.openStandard(documentId).getBody();
      const { table, tableIndex } = this._findTable(body, { label }, documentId);
      return this._readTable(table, tableIndex);
    } catch (error) {
      this._logger.error(`Failed to get table data by label: ${(error as Error).message}`);
      throw error;
    }
  }

  /** @private Finds a top-level table by zero-based index or by label (see `getTableDataByLabel`). */
  _findTable(
    body: GoogleAppsScript.Document.Body,
    source: { tableIndex?: number; label?: string },
    documentId: string
  ) {
    if (source.label === undefined) {
      const tables = body.getTables();
      const index = source.tableIndex ?? 0;
      if (index < 0 || index >= tables.length) {
        throw new Error(`Table index ${index} out of bounds (found ${tables.length} tables)`);
      }
      return { table: tables[index], tableIndex: index };
    }
    const wanted = source.label.trim().toLowerCase();
    let lastText = '';
    let tableIndex = 0;
    for (let i = 0; i < body.getNumChildren(); i++) {
      const child = body.getChild(i);
      const type = child.getType().toString();
      if (type === 'PARAGRAPH') {
        const text = child.asParagraph().getText().trim();
        if (text !== '') {
          lastText = text.toLowerCase();
        }
      } else if (type === 'TABLE') {
        if (lastText === wanted) {
          return { table: child.asTable(), tableIndex };
        }
        tableIndex++;
        lastText = '';
      }
    }
    throw new Error(`No table labelled "${source.label}" in document ${documentId}`);
  }

  /** @private Reads every cell's text of a native Table. */
  _readTable(table: GoogleAppsScript.Document.Table, tableIndex: number) {
    const numRows = table.getNumRows();
    const data: string[][] = [];
    for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
      const row = table.getRow(rowIndex);
      const rowData: string[] = [];
      for (let cellIndex = 0; cellIndex < row.getNumCells(); cellIndex++) {
        rowData.push(row.getCell(cellIndex).getText());
      }
      data.push(rowData);
    }
    this._logger.debug(`Retrieved table ${tableIndex} with ${numRows} rows`);
    return { tableIndex, numRows, numColumns: data[0] ? data[0].length : 0, data };
  }

  getTableRow(documentId: string, tableIndex: number, rowIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      const numCells = row.getNumCells();
      const cells = [];

      for (let i = 0; i < numCells; i++) {
        cells.push(row.getCell(i).getText());
      }

      return { rowIndex, cells };
    } catch (error) {
      this._logger.error(`Failed to get table row: ${(error as Error).message}`);
      throw error;
    }
  }

  getTableColumn(documentId: string, tableIndex: number, columnIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();
      const cells = [];

      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        if (columnIndex >= row.getNumCells()) {
          throw new Error(`Column index ${columnIndex} out of bounds at row ${rowIndex}`);
        }
        cells.push(row.getCell(columnIndex).getText());
      }

      return { columnIndex, cells };
    } catch (error) {
      this._logger.error(`Failed to get table column: ${(error as Error).message}`);
      throw error;
    }
  }

  insertTableRow(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    cellValues: string[] = []
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const newRow = table.insertTableRow(rowIndex);

      const numCells =
        cellValues.length || (table.getNumRows() > 0 ? table.getRow(0).getNumCells() : 1);
      for (let i = 0; i < numCells; i++) {
        newRow.appendTableCell(cellValues[i] || '');
      }

      this._logger.debug(`Inserted row at index ${rowIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        numCells
      };
    } catch (error) {
      this._logger.error(`Failed to insert table row: ${(error as Error).message}`);
      throw error;
    }
  }

  appendTableRow(documentId: string, tableIndex: number, cellValues: string[] = []) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const newRow = table.appendTableRow();

      for (const value of cellValues) {
        newRow.appendTableCell(value || '');
      }

      const newRowIndex = table.getNumRows() - 1;
      this._logger.debug(`Appended row at index ${newRowIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex: newRowIndex,
        numCells: cellValues.length
      };
    } catch (error) {
      this._logger.error(`Failed to append table row: ${(error as Error).message}`);
      throw error;
    }
  }

  deleteTableRow(documentId: string, tableIndex: number, rowIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      table.removeRow(rowIndex);
      this._logger.debug(`Deleted row ${rowIndex} from table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        deletedRowIndex: rowIndex
      };
    } catch (error) {
      this._logger.error(`Failed to delete table row: ${(error as Error).message}`);
      throw error;
    }
  }

  updateTableCell(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number,
    value: string
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const cell = row.getCell(columnIndex);
      cell.clear();
      cell.setText(value || '');

      this._logger.debug(`Updated cell [${rowIndex}, ${columnIndex}] in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        columnIndex,
        value
      };
    } catch (error) {
      this._logger.error(`Failed to update table cell: ${(error as Error).message}`);
      throw error;
    }
  }

  updateTableRow(documentId: string, tableIndex: number, rowIndex: number, cellValues: string[]) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      const numCells = Math.min(row.getNumCells(), cellValues.length);

      for (let i = 0; i < numCells; i++) {
        const cell = row.getCell(i);
        cell.clear();
        cell.setText(cellValues[i] || '');
      }

      this._logger.debug(`Updated row ${rowIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        updatedCells: numCells
      };
    } catch (error) {
      this._logger.error(`Failed to update table row: ${(error as Error).message}`);
      throw error;
    }
  }

  updateTableColumn(
    documentId: string,
    tableIndex: number,
    columnIndex: number,
    cellValues: string[]
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = Math.min(table.getNumRows(), cellValues.length);

      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        if (columnIndex >= row.getNumCells()) {
          throw new Error(`Column index ${columnIndex} out of bounds at row ${rowIndex}`);
        }
        const cell = row.getCell(columnIndex);
        cell.clear();
        cell.setText(cellValues[rowIndex] || '');
      }

      this._logger.debug(`Updated column ${columnIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        columnIndex,
        updatedRows: numRows
      };
    } catch (error) {
      this._logger.error(`Failed to update table column: ${(error as Error).message}`);
      throw error;
    }
  }

  copyTableRow(
    documentId: string,
    tableIndex: number,
    sourceRowIndex: number,
    targetRowIndex: number | null = null
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (sourceRowIndex >= table.getNumRows()) {
        throw new Error(`Source row index ${sourceRowIndex} out of bounds`);
      }

      const sourceRow = table.getRow(sourceRowIndex);
      const copiedRow = sourceRow.copy();

      let insertedRowIndex;
      if (targetRowIndex === null) {
        table.appendTableRow(copiedRow);
        insertedRowIndex = table.getNumRows() - 1;
      } else {
        if (targetRowIndex > table.getNumRows()) {
          throw new Error(`Target row index ${targetRowIndex} out of bounds`);
        }
        table.insertTableRow(targetRowIndex, copiedRow);
        insertedRowIndex = targetRowIndex;
      }

      this._logger.debug(
        `Copied row ${sourceRowIndex} to position ${insertedRowIndex} in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        sourceRowIndex,
        insertedRowIndex,
        numCells: sourceRow.getNumCells()
      };
    } catch (error) {
      this._logger.error(`Failed to copy table row: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Copies a table column's cells (preserving native formatting via
   * TableCell.copy()) from sourceColumnIndex into a new column at targetColumnIndex,
   * one row at a time. Mirrors copyTableRow's shape for columns.
   * @param {string} documentId Target document identifier.
   * @param {number} tableIndex Table ordinal.
   * @param {number} sourceColumnIndex Column to copy from.
   * @param {number} targetColumnIndex Column position to insert the copy at.
   * @returns {Object} {success, tableIndex, sourceColumnIndex, insertedColumnIndex, numRows}.
   * @throws {Error} If tableIndex is out of bounds, the table has no rows, sourceColumnIndex
   * is out of bounds, or targetColumnIndex is out of bounds (targetColumnIndex may equal the
   * first row's cell count, to insert the copy as a new last column).
   */
  copyTableColumn(
    documentId: string,
    tableIndex: number,
    sourceColumnIndex: number,
    targetColumnIndex: number
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();
      if (numRows === 0) {
        throw new Error('Table has no rows');
      }

      const firstRow = table.getRow(0);
      const numCells = firstRow.getNumCells();
      if (sourceColumnIndex >= numCells) {
        throw new Error(`Source column index ${sourceColumnIndex} out of bounds`);
      }
      if (targetColumnIndex > numCells) {
        throw new Error(
          `Target column index ${targetColumnIndex} out of bounds (max: ${numCells})`
        );
      }

      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        const copiedCell = row.getCell(sourceColumnIndex).copy();
        row.insertTableCell(targetColumnIndex, copiedCell);
      }

      this._logger.debug(
        `Copied column ${sourceColumnIndex} to position ${targetColumnIndex} in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        sourceColumnIndex,
        insertedColumnIndex: targetColumnIndex,
        numRows
      };
    } catch (error) {
      this._logger.error(`Failed to copy table column: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Replaces one table cell's text content with a sequence of styled
   * segments, clearing the cell first and re-applying each segment's captured
   * Advanced-API TextStyle via native Text.setAttributes(). Used after a
   * formatting-preserving structural clone (copyTableRow/copyTableColumn) to
   * retext the clone without discarding its cell-level (border/shading/padding)
   * attributes, which clear()/setText() do not touch.
   *
   * Offset convention: `setAttributes` is called with an inclusive end offset
   * (`offset + rendered.length - 1`) for each segment, per Apps Script's
   * `Text.setAttributes(startOffset, endOffsetInclusive, attrs)` contract.
   * @param {string} documentId Target document identifier.
   * @param {number} tableIndex Table ordinal.
   * @param {number} rowIndex Row index of the cell to retext.
   * @param {number} columnIndex Column index of the cell to retext.
   * @param {Array<{rendered: string, style: Object}>} segments Ordered text+style segments.
   * @returns {Object} {success, tableIndex, rowIndex, columnIndex, runsApplied}.
   * @throws {Error} If tableIndex/rowIndex/columnIndex is out of bounds.
   */
  setCellRunStyles(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number,
    segments: { rendered?: string; style?: GoogleAppsScript.Docs.Schema.TextStyle }[]
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }
      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }
      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const cell = row.getCell(columnIndex);
      cell.clear();
      const textElement = cell.editAsText();
      let offset = 0;
      for (const segment of segments) {
        const rendered = segment.rendered || '';
        if (rendered.length === 0) {
          continue;
        }
        textElement.appendText(rendered);
        const attrs = TextStyleMapper.toNativeAttributes(segment.style);
        if (Object.keys(attrs).length > 0) {
          textElement.setAttributes(offset, offset + rendered.length - 1, attrs);
        }
        offset += rendered.length;
      }

      this._logger.debug(
        `Applied ${segments.length} styled run(s) to cell [${rowIndex}, ${columnIndex}] in table ${tableIndex}`
      );

      return { success: true, tableIndex, rowIndex, columnIndex, runsApplied: segments.length };
    } catch (error) {
      this._logger.error(`Failed to set cell run styles: ${(error as Error).message}`);
      throw error;
    }
  }

  deleteTableColumn(documentId: string, tableIndex: number, columnIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();
      if (numRows === 0) {
        throw new Error('Table has no rows');
      }

      const firstRow = table.getRow(0);
      if (columnIndex >= firstRow.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        if (columnIndex < row.getNumCells()) {
          row.removeCell(columnIndex);
        }
      }

      this._logger.debug(`Deleted column ${columnIndex} from table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        deletedColumnIndex: columnIndex,
        affectedRows: numRows
      };
    } catch (error) {
      this._logger.error(`Failed to delete table column: ${(error as Error).message}`);
      throw error;
    }
  }

  insertTableColumn(
    documentId: string,
    tableIndex: number,
    columnIndex: number,
    cellValues: string[] = []
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();
      if (numRows === 0) {
        throw new Error('Table has no rows');
      }

      const firstRow = table.getRow(0);
      if (columnIndex > firstRow.getNumCells()) {
        throw new Error(
          `Column index ${columnIndex} out of bounds (max: ${firstRow.getNumCells()})`
        );
      }

      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        const value = cellValues[rowIndex] || '';
        row.insertTableCell(columnIndex, value);
      }

      this._logger.debug(`Inserted column at position ${columnIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        insertedColumnIndex: columnIndex,
        affectedRows: numRows
      };
    } catch (error) {
      this._logger.error(`Failed to insert table column: ${(error as Error).message}`);
      throw error;
    }
  }

  appendTableColumn(documentId: string, tableIndex: number, cellValues: string[] = []) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();
      if (numRows === 0) {
        throw new Error('Table has no rows');
      }

      let newColumnIndex = 0;
      for (let rowIndex = 0; rowIndex < numRows; rowIndex++) {
        const row = table.getRow(rowIndex);
        const value = cellValues[rowIndex] || '';
        row.appendTableCell(value);
        if (rowIndex === 0) {
          newColumnIndex = row.getNumCells() - 1;
        }
      }

      this._logger.debug(`Appended column at position ${newColumnIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        appendedColumnIndex: newColumnIndex,
        affectedRows: numRows
      };
    } catch (error) {
      this._logger.error(`Failed to append table column: ${(error as Error).message}`);
      throw error;
    }
  }

  setColumnWidth(documentId: string, tableIndex: number, columnIndex: number, widthPoints: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (table.getNumRows() === 0) {
        throw new Error('Table has no rows');
      }

      const firstRow = table.getRow(0);
      if (columnIndex >= firstRow.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      firstRow.getCell(columnIndex).setWidth(widthPoints);
      this._logger.debug(
        `Set column ${columnIndex} width to ${widthPoints} points in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        columnIndex,
        widthPoints
      };
    } catch (error) {
      this._logger.error(`Failed to set column width: ${(error as Error).message}`);
      throw error;
    }
  }

  getColumnWidth(documentId: string, tableIndex: number, columnIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (table.getNumRows() === 0) {
        throw new Error('Table has no rows');
      }

      const firstRow = table.getRow(0);
      if (columnIndex >= firstRow.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const widthPoints = firstRow.getCell(columnIndex).getWidth();
      return { tableIndex, columnIndex, widthPoints };
    } catch (error) {
      this._logger.error(`Failed to get column width: ${(error as Error).message}`);
      throw error;
    }
  }

  setRowBackgroundColor(documentId: string, tableIndex: number, rowIndex: number, color: string) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      const numCells = row.getNumCells();
      for (let cellIndex = 0; cellIndex < numCells; cellIndex++) {
        row.getCell(cellIndex).setBackgroundColor(color);
      }

      this._logger.debug(`Set row ${rowIndex} background to ${color} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        color,
        affectedCells: numCells
      };
    } catch (error) {
      this._logger.error(`Failed to set row background color: ${(error as Error).message}`);
      throw error;
    }
  }

  setRowMinimumHeight(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    heightPoints: number
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      table.getRow(rowIndex).setMinimumHeight(heightPoints);
      this._logger.debug(
        `Set row ${rowIndex} minimum height to ${heightPoints} points in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        rowIndex,
        heightPoints
      };
    } catch (error) {
      this._logger.error(`Failed to set row minimum height: ${(error as Error).message}`);
      throw error;
    }
  }

  getRowMinimumHeight(documentId: string, tableIndex: number, rowIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const heightPoints = table.getRow(rowIndex).getMinimumHeight();
      return { tableIndex, rowIndex, heightPoints };
    } catch (error) {
      this._logger.error(`Failed to get row minimum height: ${(error as Error).message}`);
      throw error;
    }
  }

  clearTableRow(documentId: string, tableIndex: number, rowIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      const numCells = row.getNumCells();
      for (let cellIndex = 0; cellIndex < numCells; cellIndex++) {
        row.getCell(cellIndex).clear();
      }

      this._logger.debug(`Cleared row ${rowIndex} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        clearedCells: numCells
      };
    } catch (error) {
      this._logger.error(`Failed to clear table row: ${(error as Error).message}`);
      throw error;
    }
  }

  setCellBackgroundColor(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number,
    color: string
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      row.getCell(columnIndex).setBackgroundColor(color);
      this._logger.debug(
        `Set cell [${rowIndex}, ${columnIndex}] background to ${color} in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        rowIndex,
        columnIndex,
        color
      };
    } catch (error) {
      this._logger.error(`Failed to set cell background color: ${(error as Error).message}`);
      throw error;
    }
  }

  getCellBackgroundColor(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const color = row.getCell(columnIndex).getBackgroundColor();
      return { tableIndex, rowIndex, columnIndex, color };
    } catch (error) {
      this._logger.error(`Failed to get cell background color: ${(error as Error).message}`);
      throw error;
    }
  }

  setCellPadding(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number,
    padding: { top?: number; bottom?: number; left?: number; right?: number }
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const cell = row.getCell(columnIndex);
      if (padding.top !== undefined) {
        cell.setPaddingTop(padding.top);
      }
      if (padding.bottom !== undefined) {
        cell.setPaddingBottom(padding.bottom);
      }
      if (padding.left !== undefined) {
        cell.setPaddingLeft(padding.left);
      }
      if (padding.right !== undefined) {
        cell.setPaddingRight(padding.right);
      }

      this._logger.debug(`Set cell [${rowIndex}, ${columnIndex}] padding in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        columnIndex,
        padding
      };
    } catch (error) {
      this._logger.error(`Failed to set cell padding: ${(error as Error).message}`);
      throw error;
    }
  }

  getCellPadding(documentId: string, tableIndex: number, rowIndex: number, columnIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const cell = row.getCell(columnIndex);
      return {
        tableIndex,
        rowIndex,
        columnIndex,
        padding: {
          top: cell.getPaddingTop(),
          bottom: cell.getPaddingBottom(),
          left: cell.getPaddingLeft(),
          right: cell.getPaddingRight()
        }
      };
    } catch (error) {
      this._logger.error(`Failed to get cell padding: ${(error as Error).message}`);
      throw error;
    }
  }

  setCellVerticalAlignment(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number,
    alignment: string
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const alignmentMap = {
        TOP: DocumentApp.VerticalAlignment.TOP,
        CENTER: DocumentApp.VerticalAlignment.CENTER,
        BOTTOM: DocumentApp.VerticalAlignment.BOTTOM
      };

      const verticalAlignment = alignmentMap[alignment.toUpperCase() as keyof typeof alignmentMap];
      if (!verticalAlignment) {
        throw new Error(`Invalid alignment: ${alignment}. Valid values: TOP, CENTER, BOTTOM`);
      }

      row.getCell(columnIndex).setVerticalAlignment(verticalAlignment);
      this._logger.debug(
        `Set cell [${rowIndex}, ${columnIndex}] vertical alignment to ${alignment} in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        rowIndex,
        columnIndex,
        alignment: alignment.toUpperCase()
      };
    } catch (error) {
      this._logger.error(`Failed to set cell vertical alignment: ${(error as Error).message}`);
      throw error;
    }
  }

  getCellVerticalAlignment(
    documentId: string,
    tableIndex: number,
    rowIndex: number,
    columnIndex: number
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const alignment = row.getCell(columnIndex).getVerticalAlignment();
      return {
        tableIndex,
        rowIndex,
        columnIndex,
        alignment: alignment ? alignment.toString() : null
      };
    } catch (error) {
      this._logger.error(`Failed to get cell vertical alignment: ${(error as Error).message}`);
      throw error;
    }
  }

  getCellDetails(documentId: string, tableIndex: number, rowIndex: number, columnIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      if (columnIndex >= row.getNumCells()) {
        throw new Error(`Column index ${columnIndex} out of bounds`);
      }

      const cell = row.getCell(columnIndex);
      const verticalAlignment = cell.getVerticalAlignment();

      return {
        tableIndex,
        rowIndex,
        columnIndex,
        text: cell.getText(),
        backgroundColor: cell.getBackgroundColor(),
        width: cell.getWidth(),
        padding: {
          top: cell.getPaddingTop(),
          bottom: cell.getPaddingBottom(),
          left: cell.getPaddingLeft(),
          right: cell.getPaddingRight()
        },
        verticalAlignment: verticalAlignment ? verticalAlignment.toString() : null,
        colSpan: cell.getColSpan(),
        rowSpan: cell.getRowSpan()
      };
    } catch (error) {
      this._logger.error(`Failed to get cell details: ${(error as Error).message}`);
      throw error;
    }
  }

  getTableMetadata(documentId: string, tableIndex: number) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      const numRows = table.getNumRows();

      let numColumns = 0;
      const columnWidths = [];
      if (numRows > 0) {
        const firstRow = table.getRow(0);
        numColumns = firstRow.getNumCells();
        for (let i = 0; i < numColumns; i++) {
          columnWidths.push(firstRow.getCell(i).getWidth());
        }
      }

      const rowMinHeights = [];
      for (let i = 0; i < numRows; i++) {
        rowMinHeights.push(table.getRow(i).getMinimumHeight());
      }

      return {
        tableIndex,
        numRows,
        numColumns,
        columnWidths,
        rowMinHeights,
        totalTables: tables.length
      };
    } catch (error) {
      this._logger.error(`Failed to get table metadata: ${(error as Error).message}`);
      throw error;
    }
  }

  setRowTextAlignment(documentId: string, tableIndex: number, rowIndex: number, alignment: string) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const alignmentMap = {
        LEFT: DocumentApp.HorizontalAlignment.LEFT,
        CENTER: DocumentApp.HorizontalAlignment.CENTER,
        RIGHT: DocumentApp.HorizontalAlignment.RIGHT,
        JUSTIFY: DocumentApp.HorizontalAlignment.JUSTIFY
      };

      const horizontalAlignment =
        alignmentMap[alignment.toUpperCase() as keyof typeof alignmentMap];
      if (!horizontalAlignment) {
        throw new Error(
          `Invalid alignment: ${alignment}. Valid values: LEFT, CENTER, RIGHT, JUSTIFY`
        );
      }

      const row = table.getRow(rowIndex);
      const numCells = row.getNumCells();
      for (let cellIndex = 0; cellIndex < numCells; cellIndex++) {
        const cell = row.getCell(cellIndex);
        const numChildren = cell.getNumChildren();
        for (let i = 0; i < numChildren; i++) {
          const child = cell.getChild(i);
          if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
            (child as GoogleAppsScript.Document.Paragraph).setAlignment(horizontalAlignment);
          }
        }
      }

      this._logger.debug(
        `Set row ${rowIndex} text alignment to ${alignment} in table ${tableIndex}`
      );

      return {
        success: true,
        tableIndex,
        rowIndex,
        alignment: alignment.toUpperCase(),
        affectedCells: numCells
      };
    } catch (error) {
      this._logger.error(`Failed to set row text alignment: ${(error as Error).message}`);
      throw error;
    }
  }

  setRowBold(documentId: string, tableIndex: number, rowIndex: number, bold: boolean = true) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const tables = body.getTables();

      if (tableIndex >= tables.length) {
        throw new Error(`Table index ${tableIndex} out of bounds`);
      }

      const table = tables[tableIndex];
      if (rowIndex >= table.getNumRows()) {
        throw new Error(`Row index ${rowIndex} out of bounds`);
      }

      const row = table.getRow(rowIndex);
      const numCells = row.getNumCells();
      for (let cellIndex = 0; cellIndex < numCells; cellIndex++) {
        row.getCell(cellIndex).editAsText().setBold(bold);
      }

      this._logger.debug(`Set row ${rowIndex} bold=${bold} in table ${tableIndex}`);

      return {
        success: true,
        tableIndex,
        rowIndex,
        bold,
        affectedCells: numCells
      };
    } catch (error) {
      this._logger.error(`Failed to set row bold: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @private
   * @description Applies header-row bold, alternating-row background and column-width
   * styling to a freshly created/inserted `Table`. Shared by `_createTableWithStandardAPI`
   * (append-at-end) and `insertTableAtMarker` (positional insertion) so the styling logic
   * lives in exactly one place regardless of how the table was placed.
   * @param {GoogleAppsScript.Document.Table} table Native table to style.
   * @param {Array<Array<string>>} data The data the table was created from (used for row/column counts).
   * @param {Object} options {headerRow, alternatingRows, columnWidths}.
   */
  _applyTableStyling(
    table: GoogleAppsScript.Document.Table,
    data: unknown[][],
    options: TableOptions = {}
  ) {
    if (options.headerRow && data.length > 0) {
      const headerRow = table.getRow(0);
      const numCells = headerRow.getNumCells();
      for (let i = 0; i < numCells; i++) {
        headerRow.getCell(i).editAsText().setBold(true);
      }
    }

    if (options.alternatingRows && data.length > 1) {
      const lightGray = '#f3f3f3';
      for (let rowIndex = 1; rowIndex < table.getNumRows(); rowIndex++) {
        if (rowIndex % 2 === 1) {
          const row = table.getRow(rowIndex);
          const numCells = row.getNumCells();
          for (let cellIndex = 0; cellIndex < numCells; cellIndex++) {
            row.getCell(cellIndex).setBackgroundColor(lightGray);
          }
        }
      }
    }

    if (options.columnWidths && Array.isArray(options.columnWidths)) {
      for (let colIndex = 0; colIndex < options.columnWidths.length; colIndex++) {
        const width = options.columnWidths[colIndex];
        if (width && table.getNumRows() > 0) {
          table.getRow(0).getCell(colIndex).setWidth(width);
        }
      }
    }
  }

  /**
   * @private
   * @description Bridges DocumentBuilder to native DocumentApp for table creation. Supports header styling and alternating row backgrounds.
   * @param {string} documentId Target document identifier.
   * @param {Object} op Table parameters {data, options: {headerRow, alternatingRows, columnWidths}}.
   * @returns {Object} Result summary {success, rows, columns}.
   */
  _createTableWithStandardAPI(
    documentId: string,
    op: Pick<Extract<DocumentOperation, { type: 'createTable' }>, 'data' | 'options'>
  ) {
    const data = op.data;
    const options = op.options || {};

    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();
      const table = body.appendTable(data as string[][]);

      this._applyTableStyling(table, data, options);

      this._logger.debug(`Created table with ${data.length} rows using standard API`);

      return {
        success: true,
        rows: data.length,
        columns: data[0] ? data[0].length : 0
      };
    } catch (error) {
      this._logger.error(`Failed to create table with standard API: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * @description Inserts a table immediately after the paragraph/element containing
   * `markerText`, instead of appending it at the document's end. Locates the marker via
   * native `body.findText()`, walks up from the matched text run to the top-level child of
   * `body` (a Paragraph/ListItem/etc.), and inserts the table right after that child's index.
   *
   * The marker text itself is NOT removed by this call — the caller (e.g. a facade doing a
   * scan-then-remove flow) is expected to remove it separately using the returned
   * `foundElementIndex`/its own marker-search logic. This mirrors the existing
   * find-placeholder / remove-text split already used by callers of `appendTable`.
   *
   * @param {string} documentId Target document identifier.
   * @param {string} markerText Literal text to search for (e.g. `{{TABELLA:sheetId}}`).
   * @param {Array<Array<string>>} data Table cell data.
   * @param {Object} [options={}] {headerRow, alternatingRows, columnWidths} - same as `_createTableWithStandardAPI`.
   * @returns {Object} Result summary {success, rows, columns, foundElementIndex}.
   * @throws {Error} If `markerText` is not found in the document (no silent fallback to append).
   */
  insertTableAtMarker(
    documentId: string,
    markerText: string,
    data: unknown[][],
    options: TableOptions = {}
  ) {
    try {
      const doc = this.facade.openStandard(documentId);
      const body = doc.getBody();

      const childIndex = this._markerChildIndex(body, markerText, documentId);
      const table = body.insertTable(childIndex + 1, data as string[][]);

      this._applyTableStyling(table, data, options);

      this._logger.debug(
        `Inserted table with ${data.length} rows at marker "${markerText}" in document ${documentId}`
      );

      return {
        success: true,
        rows: data.length,
        columns: data[0] ? data[0].length : 0,
        foundElementIndex: childIndex
      };
    } catch (error) {
      this._logger.error(`Failed to insert table at marker: ${(error as Error).message}`);
      throw error;
    }
  }

  /** @private Top-level body child index of the paragraph containing `markerText`. Throws if absent. */
  _markerChildIndex(body: GoogleAppsScript.Document.Body, markerText: string, documentId: string) {
    // findText takes a regular expression; markers are literal text.
    const rangeElement = body.findText(markerText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!rangeElement) {
      throw new Error(`Marker text "${markerText}" not found in document ${documentId}`);
    }

    // Walk up from the matched text run to the top-level child of `body`
    // (native DocumentApp elements expose getParent(); a nested Text run's
    // ancestor chain typically resolves to its containing Paragraph/ListItem,
    // which IS the direct child of body). Elements obtained via separate
    // calls (e.g. this walked-up parent vs. the `body` captured above) are
    // not guaranteed to be reference-equal even when they represent the
    // same underlying Body, so `!== body` can fail to ever match, walking
    // one hop too far onto the Body's own getParent() (which returns null)
    // and crashing on the next iteration. Compare by type instead
    // (stringified, avoiding a direct DocumentApp.ElementType reference).
    let element = rangeElement.getElement();
    while (typeof element.getParent === 'function') {
      const parent = element.getParent();
      if (!parent || parent.getType().toString() === 'BODY_SECTION') {
        break;
      }
      element = parent;
    }
    return body.getChildIndex(element);
  }

  /**
   * @description Copies a table of another document, with its original formatting (styles,
   * backgrounds, merged cells, widths), immediately after the paragraph containing `markerText`.
   * Does NOT remove the marker text itself. The target document model stays open: flush it
   * (`saveAndClose`) before any Docs-API write on the same file.
   * @param {string} targetDocumentId Document receiving the table.
   * @param {string} markerText Literal text locating the insertion point.
   * @param {string} sourceDocumentId Document holding the table.
   * @param {{tableIndex?: number, label?: string}} source Zero-based table index, or label (see `getTableDataByLabel`).
   * @returns {Object} {success, rows, columns, foundElementIndex}.
   */
  copyTableToMarker(
    targetDocumentId: string,
    markerText: string,
    sourceDocumentId: string,
    source: { tableIndex?: number; label?: string }
  ) {
    try {
      const { table } = this._findTable(
        this.facade.openStandard(sourceDocumentId).getBody(),
        source,
        sourceDocumentId
      );
      const body = this.facade.openStandard(targetDocumentId).getBody();
      const childIndex = this._markerChildIndex(body, markerText, targetDocumentId);
      body.insertTable(childIndex + 1, table.copy());
      return {
        success: true,
        rows: table.getNumRows(),
        columns: table.getNumRows() > 0 ? table.getRow(0).getNumCells() : 0,
        foundElementIndex: childIndex
      };
    } catch (error) {
      this._logger.error(`Failed to copy table to marker: ${(error as Error).message}`);
      throw error;
    }
  }
}
