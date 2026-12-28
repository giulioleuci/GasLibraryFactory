// ===================================================================
// FILE: GoogleApiWrapper/src/internal/services-managers/__tests__/DocumentTableManager.test.js
// ===================================================================
// Coverage: insertTableAtMarker() positional table insertion, plus a
// regression-safety check that _createTableWithStandardAPI (append-at-end)
// keeps working unchanged after the styling logic was extracted into a
// shared helper.
// ===================================================================

import { DocumentTableManager } from '../DocumentTableManager.js';

describe('DocumentTableManager', () => {
  let manager: DocumentTableManager;
  let facade: ReturnType<typeof createFacade>;
  function createFacade() {
    return {
      _executeWithRetry: <T>(fn: () => T) => fn(),
      getDocumentTables: jest.fn(() => []),
      _logger: logger,
      _cache: {},
      _utils: {},
      _exceptionService: {},
      openStandard: jest.fn()
    };
  }

  let logger: ReturnType<typeof createLogger>;
  function createLogger() {
    return {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn()
    };
  }

  /**
   * Builds a fake table object compatible with the subset of the native
   * DocumentApp `Table` API that `_applyTableStyling` touches
   * (getRow/getNumRows -> Row.getNumCells/getCell -> Cell.editAsText/setBackgroundColor/setWidth).
   */
  function makeFakeTable(data: unknown[][]) {
    const rows = data.map((rowValues) => {
      const cells = rowValues.map(() => {
        const cell = {
          bold: false,
          backgroundColor: null as string | null,
          width: null as number | null,
          editAsText: jest.fn(() => ({
            setBold: jest.fn((value: boolean) => {
              cell.bold = value;
            })
          })),
          setBackgroundColor: jest.fn((color: string) => {
            cell.backgroundColor = color;
          }),
          setWidth: jest.fn((width: number) => {
            cell.width = width;
          })
        };
        return cell;
      });

      return {
        getNumCells: jest.fn(() => cells.length),
        getCell: jest.fn((i: number) => cells[i])
      };
    });

    return {
      getNumRows: jest.fn(() => rows.length),
      getRow: jest.fn((i: number) => rows[i])
    };
  }

  /** Builds a fake body supporting findText/getChildIndex/insertTable/appendTable. */
  function makeFakeBody({
    findTextResult = undefined,
    childIndex = 2
  }: { findTextResult?: unknown; childIndex?: number } = {}) {
    const insertedTable: ReturnType<typeof makeFakeTable> & {
      __insertedAt?: number;
      __insertedData?: unknown[][];
    } = makeFakeTable([]);
    const appendedTable = makeFakeTable([]);

    const body = {
      findText: jest.fn(() => findTextResult),
      getChildIndex: jest.fn(() => childIndex),
      insertTable: jest.fn((index: number, data: unknown[][]) => {
        insertedTable.__insertedAt = index;
        insertedTable.__insertedData = data;
        return makeFakeTable(data);
      }),
      appendTable: jest.fn((data: unknown[][]) => makeFakeTable(data))
    };

    return { body, insertedTable, appendedTable };
  }

  beforeEach(() => {
    logger = createLogger();

    facade = createFacade();

    manager = new DocumentTableManager(facade);
  });

  describe('getTableData / getTableDataByLabel', () => {
    const tbl = (rows: string[][]) => ({
      getNumRows: () => rows.length,
      getRow: (r: number) => ({
        getNumCells: () => rows[r].length,
        getCell: (c: number) => ({ getText: () => rows[r][c] })
      })
    });
    const para = (text: string) => ({
      getType: () => 'PARAGRAPH',
      asParagraph: () => ({ getText: () => text })
    });
    const table = (rows: string[][]) => ({ getType: () => 'TABLE', asTable: () => tbl(rows) });
    const withChildren = (children: unknown[]) =>
      facade.openStandard.mockReturnValue({
        getBody: () => ({
          getNumChildren: () => children.length,
          getChild: (i: number) => children[i],
          getTables: () =>
            children
              .filter((c) => (c as { getType: () => string }).getType() === 'TABLE')
              .map((c) => (c as { asTable: () => unknown }).asTable())
        })
      });

    it('selects by index', () => {
      withChildren([para('A'), table([['a']]), para('B'), table([['b1', 'b2']])]);
      expect(manager.getTableData('d', 1).data).toEqual([['b1', 'b2']]);
    });

    it('selects by label: trimmed, case-insensitive, skipping empty paragraphs', () => {
      withChildren([
        para('Intro'),
        table([['x']]),
        para('  Programma Svolto '),
        para(''),
        table([['y']])
      ]);
      const res = manager.getTableDataByLabel('d', 'programma svolto');
      expect(res).toEqual({ tableIndex: 1, numRows: 1, numColumns: 1, data: [['y']] });
    });

    it('throws when no table has the label', () => {
      withChildren([para('Intro'), table([['x']])]);
      expect(() => manager.getTableDataByLabel('d', 'nope')).toThrow('No table labelled "nope"');
    });
  });

  describe('copyTableToMarker()', () => {
    it('inserts a copy of the source table (original formatting) after the marker paragraph, by index and by label', () => {
      const copy = { copied: true };
      const srcTable = {
        copy: jest.fn(() => copy),
        getNumRows: () => 2,
        getRow: () => ({ getNumCells: () => 3 })
      };
      const para = (text: string) => ({
        getType: () => 'PARAGRAPH',
        asParagraph: () => ({ getText: () => text })
      });
      const children = [
        para('Intro'),
        para('Programma'),
        { getType: () => 'TABLE', asTable: () => srcTable }
      ];
      const source = {
        getBody: () => ({
          getTables: () => [srcTable],
          getNumChildren: () => children.length,
          getChild: (i: number) => children[i]
        })
      };
      const paragraph = { getParent: jest.fn(), getType: () => 'PARAGRAPH' };
      const targetBody = {
        findText: jest.fn(() => ({ getElement: () => ({ getParent: () => paragraph }) })),
        getChildIndex: jest.fn(() => 4),
        insertTable: jest.fn()
      };
      paragraph.getParent.mockReturnValue({ getType: () => 'BODY_SECTION' });
      facade.openStandard.mockImplementation((id: string) =>
        id === 'src' ? source : { getBody: () => targetBody }
      );

      const byIndex = manager.copyTableToMarker('tgt', '{{M}}', 'src', { tableIndex: 0 });
      manager.copyTableToMarker('tgt', '{{M}}', 'src', { label: ' programma ' });

      expect(targetBody.insertTable).toHaveBeenNthCalledWith(1, 5, copy);
      expect(targetBody.insertTable).toHaveBeenNthCalledWith(2, 5, copy);
      expect(byIndex).toMatchObject({ success: true, rows: 2, columns: 3, foundElementIndex: 4 });
    });

    it('throws when the source table does not exist', () => {
      facade.openStandard.mockReturnValue({
        getBody: () => ({ getTables: () => [], getNumChildren: () => 0 })
      });
      expect(() => manager.copyTableToMarker('t', '{{M}}', 's', { tableIndex: 1 })).toThrow(
        'out of bounds'
      );
      expect(() => manager.copyTableToMarker('t', '{{M}}', 's', { label: 'x' })).toThrow(
        'No table labelled "x"'
      );
    });
  });

  describe('insertTableAtMarker()', () => {
    it('inserts the table immediately after the marker (not at document end)', () => {
      const paragraphElement = { getParent: jest.fn(), getType: jest.fn(() => 'PARAGRAPH') };
      const foundElement = {
        getParent: jest.fn(() => paragraphElement)
      };
      const rangeElement = { getElement: jest.fn(() => foundElement) };

      const insertedTableResult = makeFakeTable([['A', 'B']]);
      const body = {
        findText: jest.fn(() => rangeElement),
        getChildIndex: jest.fn(() => 4),
        insertTable: jest.fn(() => insertedTableResult),
        appendTable: jest.fn(),
        getType: jest.fn(() => 'BODY_SECTION')
      };
      // Marker text run's containing paragraph IS the top-level child of body.
      paragraphElement.getParent.mockReturnValue(body);

      const doc = { getBody: jest.fn(() => body) };
      facade.openStandard.mockReturnValue(doc);

      const data = [['A', 'B']];
      const result = manager.insertTableAtMarker('doc123', '{{TABELLA:sheet1}}', data);

      expect(facade.openStandard).toHaveBeenCalledWith('doc123');
      expect(body.findText).toHaveBeenCalledWith('\\{\\{TABELLA:sheet1\\}\\}');
      // Walked up from the text run to the top-level paragraph child of body.
      expect(body.getChildIndex).toHaveBeenCalledWith(paragraphElement);
      // Inserted right after the marker's paragraph (childIndex + 1), NOT appended at the end.
      expect(body.insertTable).toHaveBeenCalledWith(5, data);
      expect(body.appendTable).not.toHaveBeenCalled();

      expect(result.success).toBe(true);
      expect(result.rows).toBe(1);
      expect(result.columns).toBe(2);
      expect(result.foundElementIndex).toBe(4);
    });

    it('searches the marker literally: findText takes a regular expression', () => {
      const { body } = makeFakeBody({ findTextResult: null });
      facade.openStandard.mockReturnValue({ getBody: jest.fn(() => body) });
      const marker = '{{TABELLA_DOC:Metodi (L. Scientifico)}}';

      expect(() => manager.insertTableAtMarker('doc123', marker, [['x']])).toThrow(marker);

      const [pattern] = body.findText.mock.calls[0] as unknown as [string];
      expect(new RegExp(pattern).exec(`before ${marker} after`)?.[0]).toBe(marker);
    });

    it('throws a clear error and does not fall back to append when marker is not found', () => {
      const { body } = makeFakeBody({ findTextResult: null });
      const doc = { getBody: jest.fn(() => body) };
      facade.openStandard.mockReturnValue(doc);

      expect(() => {
        manager.insertTableAtMarker('doc123', '{{TABELLA:missing}}', [['x']]);
      }).toThrow(/{{TABELLA:missing}}/);

      expect(body.insertTable).not.toHaveBeenCalled();
      expect(body.appendTable).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });

    it('applies header-row bold styling on the positional path', () => {
      const paragraphElement = {
        getParent: jest.fn<unknown, []>(() => 'BODY_MARKER'),
        getType: jest.fn(() => 'PARAGRAPH')
      };
      const foundElement = { getParent: jest.fn(() => paragraphElement) };
      const rangeElement = { getElement: jest.fn(() => foundElement) };

      const data = [
        ['H1', 'H2'],
        ['r1', 'r2']
      ];
      const insertedTableResult = makeFakeTable(data);

      const body = {
        findText: jest.fn(() => rangeElement),
        getChildIndex: jest.fn(() => 0),
        insertTable: jest.fn(() => insertedTableResult),
        appendTable: jest.fn(),
        getType: jest.fn(() => 'BODY_SECTION')
      };
      paragraphElement.getParent.mockReturnValue(body);

      const doc = { getBody: jest.fn(() => body) };
      facade.openStandard.mockReturnValue(doc);

      manager.insertTableAtMarker('doc123', '{{TABELLA:sheet1}}', data, {
        headerRow: true,
        alternatingRows: true
      });

      const headerRow = insertedTableResult.getRow(0);
      expect(headerRow.getCell(0).bold).toBe(true);
      expect(headerRow.getCell(1).bold).toBe(true);

      const secondRow = insertedTableResult.getRow(1);
      expect(secondRow.getCell(0).backgroundColor).toBe('#f3f3f3');
    });
  });

  describe('appendTable / _createTableWithStandardAPI (backward compatibility)', () => {
    it('still appends the table at the end of the document body (no marker path)', () => {
      const data = [['A', 'B']];
      const appendedTableResult = makeFakeTable(data);
      const body = {
        appendTable: jest.fn(() => appendedTableResult),
        findText: jest.fn(),
        insertTable: jest.fn()
      };
      const doc = { getBody: jest.fn(() => body) };
      facade.openStandard.mockReturnValue(doc);

      const result = manager._createTableWithStandardAPI('doc123', { data, options: {} });

      expect(body.appendTable).toHaveBeenCalledWith(data);
      expect(body.insertTable).not.toHaveBeenCalled();
      expect(result.success).toBe(true);
      expect(result.rows).toBe(1);
      expect(result.columns).toBe(2);
    });

    it('still applies header/alternating-row styling on the append path', () => {
      const data = [
        ['H1', 'H2'],
        ['r1', 'r2'],
        ['r3', 'r4']
      ];
      const appendedTableResult = makeFakeTable(data);
      const body = {
        appendTable: jest.fn(() => appendedTableResult),
        findText: jest.fn(),
        insertTable: jest.fn()
      };
      const doc = { getBody: jest.fn(() => body) };
      facade.openStandard.mockReturnValue(doc);

      manager._createTableWithStandardAPI('doc123', {
        data,
        options: { headerRow: true, alternatingRows: true, columnWidths: [100, 200] }
      });

      const headerRow = appendedTableResult.getRow(0);
      expect(headerRow.getCell(0).bold).toBe(true);
      expect(headerRow.getCell(0).width).toBe(100);
      expect(headerRow.getCell(1).width).toBe(200);

      const row1 = appendedTableResult.getRow(1);
      expect(row1.getCell(0).backgroundColor).toBe('#f3f3f3');
    });
  });

  describe('copyTableColumn()', () => {
    let mockCell: ReturnType<typeof createMockCell>,
      mockCopiedCell: ReturnType<typeof createMockCopiedCell>,
      mockRow: ReturnType<typeof createMockRow>,
      mockTable2: ReturnType<typeof createMockTable2>,
      mockBody2: ReturnType<typeof createMockBody2>,
      mockDoc2: ReturnType<typeof createMockDoc2>;
    function createMockDoc2() {
      return { getBody: jest.fn(() => mockBody2) };
    }

    function createMockBody2() {
      return { getTables: jest.fn(() => [mockTable2]) };
    }

    function createMockTable2() {
      return {
        getNumRows: jest.fn(() => 3),
        getRow: jest.fn(() => mockRow)
      };
    }

    function createMockRow() {
      return {
        getCell: jest.fn(() => mockCell),
        getNumCells: jest.fn(() => 3),
        insertTableCell: jest.fn()
      };
    }

    function createMockCopiedCell() {
      return { __copied: true };
    }

    function createMockCell() {
      return { copy: jest.fn(() => mockCopiedCell) };
    }

    beforeEach(() => {
      Object.assign(global, { DocumentApp: { Attribute: { BOLD: 'BOLD' } } });
      mockCopiedCell = createMockCopiedCell();
      mockCell = createMockCell();
      mockRow = createMockRow();
      mockTable2 = createMockTable2();
      mockBody2 = createMockBody2();
      mockDoc2 = createMockDoc2();
      facade.openStandard = jest.fn(() => mockDoc2);
    });

    it("copies each row's source cell and inserts it at the target column", () => {
      const result = manager.copyTableColumn('doc123', 0, 0, 2);

      // 1 call for the upfront firstRow bounds check + 3 calls in the copy loop.
      expect(mockTable2.getRow).toHaveBeenCalledTimes(4);
      expect(mockRow.getCell).toHaveBeenCalledWith(0);
      expect(mockCell.copy).toHaveBeenCalledTimes(3);
      expect(mockRow.insertTableCell).toHaveBeenCalledWith(2, mockCopiedCell);
      expect(mockRow.insertTableCell).toHaveBeenCalledTimes(3);
      expect(result).toEqual({
        success: true,
        tableIndex: 0,
        sourceColumnIndex: 0,
        insertedColumnIndex: 2,
        numRows: 3
      });
    });

    it('throws for an out-of-bounds table index', () => {
      expect(() => manager.copyTableColumn('doc123', 5, 0, 1)).toThrow(
        'Table index 5 out of bounds'
      );
    });

    it('throws for an out-of-bounds sourceColumnIndex without touching any row', () => {
      // mockRow.getNumCells() === 3, so index 3 is already past the last valid cell (0-2).
      expect(() => manager.copyTableColumn('doc123', 0, 3, 1)).toThrow(
        'Source column index 3 out of bounds'
      );
      expect(mockCell.copy).not.toHaveBeenCalled();
      expect(mockRow.insertTableCell).not.toHaveBeenCalled();
    });

    it('throws for an out-of-bounds targetColumnIndex', () => {
      // numCells === 3, so 4 is out of bounds, but 3 (append-at-end) is allowed.
      expect(() => manager.copyTableColumn('doc123', 0, 0, 4)).toThrow(
        'Target column index 4 out of bounds (max: 3)'
      );
      expect(mockCell.copy).not.toHaveBeenCalled();
      expect(mockRow.insertTableCell).not.toHaveBeenCalled();
    });

    it('allows targetColumnIndex equal to the cell count (append as new last column)', () => {
      const result = manager.copyTableColumn('doc123', 0, 0, 3);

      expect(mockRow.insertTableCell).toHaveBeenCalledWith(3, mockCopiedCell);
      expect(result.insertedColumnIndex).toBe(3);
    });

    it('throws a clean error when the table has no rows', () => {
      mockTable2.getNumRows = jest.fn(() => 0);

      expect(() => manager.copyTableColumn('doc123', 0, 0, 0)).toThrow('Table has no rows');
      expect(mockTable2.getRow).not.toHaveBeenCalled();
    });
  });

  describe('setCellRunStyles()', () => {
    let mockTextElement: ReturnType<typeof createMockTextElement>,
      mockCell: ReturnType<typeof createMockCell>,
      mockRow: ReturnType<typeof createMockRow>,
      mockTable2: ReturnType<typeof createMockTable2>,
      mockBody2: ReturnType<typeof createMockBody2>,
      mockDoc2: ReturnType<typeof createMockDoc2>;
    function createMockDoc2() {
      return { getBody: jest.fn(() => mockBody2) };
    }

    function createMockBody2() {
      return { getTables: jest.fn(() => [mockTable2]) };
    }

    function createMockTable2() {
      return { getNumRows: jest.fn(() => 1), getRow: jest.fn(() => mockRow) };
    }

    function createMockRow() {
      return { getNumCells: jest.fn(() => 2), getCell: jest.fn(() => mockCell) };
    }

    function createMockCell() {
      return {
        clear: jest.fn(),
        editAsText: jest.fn(() => mockTextElement)
      };
    }

    function createMockTextElement() {
      return {
        appendText: jest.fn(),
        setAttributes: jest.fn()
      };
    }

    beforeEach(() => {
      Object.assign(global, {
        DocumentApp: { Attribute: { BOLD: 'BOLD', FONT_SIZE: 'FONT_SIZE' } }
      });
      mockTextElement = createMockTextElement();
      mockCell = createMockCell();
      mockRow = createMockRow();
      mockTable2 = createMockTable2();
      mockBody2 = createMockBody2();
      mockDoc2 = createMockDoc2();
      facade.openStandard = jest.fn(() => mockDoc2);
    });

    it("clears the cell, appends each segment's text, and applies its native style", () => {
      const segments = [
        { rendered: 'Mario ', style: {} },
        { rendered: 'Rossi', style: { bold: true } }
      ];

      const result = manager.setCellRunStyles('doc123', 0, 0, 0, segments);

      expect(mockCell.clear).toHaveBeenCalled();
      expect(mockTextElement.appendText).toHaveBeenCalledWith('Mario ');
      expect(mockTextElement.appendText).toHaveBeenCalledWith('Rossi');
      expect(mockTextElement.setAttributes).toHaveBeenCalledWith(6, 10, { BOLD: true });
      expect(result).toEqual({
        success: true,
        tableIndex: 0,
        rowIndex: 0,
        columnIndex: 0,
        runsApplied: 2
      });
    });

    it('skips setAttributes for a segment whose style maps to no attributes', () => {
      manager.setCellRunStyles('doc123', 0, 0, 0, [{ rendered: 'plain', style: {} }]);
      expect(mockTextElement.setAttributes).not.toHaveBeenCalled();
    });

    it('skips appendText/setAttributes entirely for an empty rendered segment', () => {
      manager.setCellRunStyles('doc123', 0, 0, 0, [{ rendered: '', style: { bold: true } }]);
      expect(mockTextElement.appendText).not.toHaveBeenCalled();
      expect(mockTextElement.setAttributes).not.toHaveBeenCalled();
    });
  });
});
