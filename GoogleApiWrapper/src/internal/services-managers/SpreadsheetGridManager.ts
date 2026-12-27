type ColumnWidth = { sheetName: string; startColumn: number; endColumn: number; width: number };
type RangeProtection = {
  range: string;
  description?: string;
  warningOnly?: boolean;
  editors?: GoogleAppsScript.Sheets.Schema.Editors;
};
type ProtectionUpdate = {
  id: number;
  editors: GoogleAppsScript.Sheets.Schema.Editors;
  warningOnly?: boolean;
};
import type { SpreadsheetService } from '../../services/SpreadsheetService.js';
/**
 * @file GoogleApiWrapper/src/services/managers/SpreadsheetGridManager.js
 * @description Manager for structural and formatting changes (sheets, widths, formats, protections).
 */

/**
 * Manages structural and formatting changes for Google Sheets grids.
 */
export class SpreadsheetGridManager {
  declare facade: SpreadsheetService;
  declare _logger: SpreadsheetService['_logger'];

  constructor(facade: SpreadsheetService) {
    this.facade = facade;
    this._logger = facade._logger;
  }

  formatRanges(
    spreadsheetId: string,
    formatRequests:
      | { range: string; format: GoogleAppsScript.Sheets.Schema.CellFormat }
      | { range: string; format: GoogleAppsScript.Sheets.Schema.CellFormat }[],
    options: {
      dryRun?: boolean;
      globalEditors?: GoogleAppsScript.Sheets.Schema.Editors;
      onError?: string;
    } = {}
  ) {
    const requestsArray = Array.isArray(formatRequests) ? formatRequests : [formatRequests];
    if (this.facade._isDryRun(options)) {
      this._logger.info(
        `[DRY-RUN] Would format ${requestsArray.length} range(s) in spreadsheet ${spreadsheetId}`
      );
      return {
        updatedSpreadsheet: spreadsheetId,
        replies: requestsArray.map(() => ({})),
        dryRun: true
      };
    }
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const requests = requestsArray.map((req) => ({
      repeatCell: {
        range: this.facade._parseRangeToGridRange(req.range, sheets),
        cell: { userEnteredFormat: req.format },
        fields: 'userEnteredFormat'
      }
    }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId, requestCount: requests.length },
      3
    );
    return { updatedSpreadsheet: result.spreadsheetId, replies: result.replies };
  }

  setColumnWidths(
    spreadsheetId: string,
    widthRequests: ColumnWidth | ColumnWidth[],
    _options: {
      dryRun?: boolean;
      globalEditors?: GoogleAppsScript.Sheets.Schema.Editors;
      onError?: string;
    } = {}
  ) {
    const requestsArray = Array.isArray(widthRequests) ? widthRequests : [widthRequests];
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const sheetMap: Record<string, number | undefined> = {};
    sheets.forEach((sheet) => {
      sheetMap[sheet.properties!.title!] = sheet.properties!.sheetId;
    });
    const requests = requestsArray.map((req) => ({
      updateDimensionProperties: {
        range: {
          sheetId: sheetMap[req.sheetName],
          dimension: 'COLUMNS',
          startIndex: req.startColumn,
          endIndex: req.endColumn
        },
        properties: { pixelSize: req.width },
        fields: 'pixelSize'
      }
    }));
    return this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
  }

  createSheets(
    spreadsheetId: string,
    sheetRequests:
      | GoogleAppsScript.Sheets.Schema.SheetProperties
      | GoogleAppsScript.Sheets.Schema.SheetProperties[],
    options: {
      dryRun?: boolean;
      globalEditors?: GoogleAppsScript.Sheets.Schema.Editors;
      onError?: string;
    } = {}
  ) {
    const requestsArray = Array.isArray(sheetRequests) ? sheetRequests : [sheetRequests];
    if (this.facade._isDryRun(options)) {
      this._logger.info(
        `[DRY-RUN] Would create ${requestsArray.length} sheet(s) in spreadsheet ${spreadsheetId}`
      );
      return {
        spreadsheetId,
        replies: requestsArray.map((req, i) => ({
          addSheet: {
            properties: { sheetId: `dry-run-sheet-${i}`, title: req.title, index: req.index || i }
          }
        })),
        dryRun: true
      };
    }
    const requests = requestsArray.map((req) => ({
      addSheet: { properties: { title: req.title, index: req.index } }
    }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    return result;
  }

  deleteSheets(
    spreadsheetId: string,
    sheetIds: number | string | (number | string)[],
    options: {
      dryRun?: boolean;
      globalEditors?: GoogleAppsScript.Sheets.Schema.Editors;
      onError?: string;
    } = {}
  ) {
    const idsArray = Array.isArray(sheetIds) ? sheetIds : [sheetIds];
    if (this.facade._isDryRun(options)) {
      this._logger.info(
        `[DRY-RUN] Would delete ${idsArray.length} sheet(s) from spreadsheet ${spreadsheetId}`
      );
      return { spreadsheetId, replies: idsArray.map(() => ({})), dryRun: true };
    }
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const sheetMap: Record<string, number | undefined> = {};
    sheets.forEach((sheet) => {
      sheetMap[sheet.properties!.title!] = sheet.properties!.sheetId;
      sheetMap[sheet.properties!.sheetId!] = sheet.properties!.sheetId;
    });
    const requests = idsArray.map((id) => ({
      deleteSheet: { sheetId: typeof id === 'string' ? sheetMap[id] : id }
    }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    return result;
  }

  deleteRow(spreadsheetId: string, sheetName: string, rowIndex: number) {
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const sheetMeta = sheets.find((s) => s.properties!.title === sheetName);
    if (!sheetMeta) {
      throw new Error(`Sheet '${sheetName}' not found in spreadsheet ${spreadsheetId}`);
    }
    const requests = [
      {
        deleteDimension: {
          range: {
            sheetId: sheetMeta.properties!.sheetId,
            dimension: 'ROWS',
            startIndex: rowIndex - 1,
            endIndex: rowIndex
          }
        }
      }
    ];
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    return result;
  }

  /**
   * Deletes one column using a one-based column index.
   * @param {string} spreadsheetId Spreadsheet identifier.
   * @param {string} sheetName Target sheet title.
   * @param {number} columnIndex One-based column index to delete.
   * @returns {*} Sheets batch-update result.
   */
  deleteColumn(spreadsheetId: string, sheetName: string, columnIndex: number) {
    if (!Number.isInteger(columnIndex) || columnIndex < 1) {
      throw new Error('columnIndex must be a positive integer');
    }
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const sheetMeta = sheets.find((s) => s.properties!.title === sheetName);
    if (!sheetMeta) {
      throw new Error(`Sheet '${sheetName}' not found in spreadsheet ${spreadsheetId}`);
    }
    const requests = [
      {
        deleteDimension: {
          range: {
            sheetId: sheetMeta.properties!.sheetId,
            dimension: 'COLUMNS',
            startIndex: columnIndex - 1,
            endIndex: columnIndex
          }
        }
      }
    ];
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    return result;
  }

  deleteRows(spreadsheetId: string, sheetName: string, rowIndices: number[] | null | undefined) {
    if (!rowIndices || rowIndices.length === 0) {
      return null;
    }
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    const sheetMeta = sheets.find((s) => s.properties!.title === sheetName);
    if (!sheetMeta) {
      throw new Error(`Sheet '${sheetName}' not found in spreadsheet ${spreadsheetId}`);
    }
    const sortedIndices = [...rowIndices].sort((a, b) => b - a);
    const requests = sortedIndices.map((rowIndex) => ({
      deleteDimension: {
        range: {
          sheetId: sheetMeta.properties!.sheetId,
          dimension: 'ROWS',
          startIndex: rowIndex - 1,
          endIndex: rowIndex
        }
      }
    }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    return result;
  }

  expandSheetGrid(spreadsheetId: string, sheetId: number, rowCount: number, columnCount: number) {
    const requests = [
      {
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { rowCount, columnCount } },
          fields: 'gridProperties(rowCount,columnCount)'
        }
      }
    ];
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId },
      3
    );
    this.facade._clearSheetMetadataCache(spreadsheetId);
    this._logger.info(
      `Expanded sheet grid (sheetId: ${sheetId}) to ${rowCount} rows × ${columnCount} columns`
    );
    return result;
  }

  getProtectedRanges(spreadsheetId: string, sheetName: string | null = null) {
    this._logger.debug(`Retrieving protected ranges for spreadsheet: ${spreadsheetId}`);
    const metadata = this.facade._executeWithRetry(
      () =>
        Sheets!.Spreadsheets!.get(spreadsheetId, {
          fields: 'sheets(properties(sheetId,title),protectedRanges)'
        }),
      { spreadsheetId },
      3
    );
    const protectedRanges: {
      id?: number;
      range?: GoogleAppsScript.Sheets.Schema.GridRange;
      description: string;
      editors: GoogleAppsScript.Sheets.Schema.Editors;
      sheetId?: number;
      sheetName?: string;
      warningOnly: boolean;
    }[] = [];
    (metadata.sheets || []).forEach((sheet) => {
      if (sheetName && sheet.properties!.title !== sheetName) {
        return;
      }
      (sheet.protectedRanges || []).forEach((pr) => {
        protectedRanges.push({
          id: pr.protectedRangeId,
          range: pr.range,
          description: pr.description || '',
          editors: pr.editors || {},
          sheetId: sheet.properties!.sheetId,
          sheetName: sheet.properties!.title,
          warningOnly: pr.warningOnly || false
        });
      });
    });
    this._logger.debug(`Found ${protectedRanges.length} protected range(s)`);
    return protectedRanges;
  }

  deleteProtectedRanges(spreadsheetId: string, protectedRangeIds: number | number[]) {
    const idsArray = Array.isArray(protectedRangeIds) ? protectedRangeIds : [protectedRangeIds];
    this._logger.debug(`Deleting ${idsArray.length} protected range(s)`);
    const requests = idsArray.map((id) => ({ deleteProtectedRange: { protectedRangeId: id } }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId, requestCount: requests.length },
      3
    );
    this._logger.info(`Deleted ${idsArray.length} protected range(s)`);
    return {
      spreadsheetId: result.spreadsheetId,
      deletedCount: idsArray.length,
      replies: result.replies
    };
  }

  /**
   * Replaces the editors of existing protected ranges, by id, in one atomic batch: unlike
   * delete + protectRanges, no range is ever left open. The running user stays an editor,
   * as with protectRanges.
   */
  updateProtectedRanges(
    spreadsheetId: string,
    updates: ProtectionUpdate | ProtectionUpdate[]
  ): { spreadsheetId?: string; updatedCount: number } {
    const updatesArray = Array.isArray(updates) ? updates : [updates];
    if (updatesArray.length === 0) {
      return { spreadsheetId, updatedCount: 0 };
    }
    const runningUser = Session.getEffectiveUser().getEmail();
    const requests = updatesArray.map(({ id, editors, warningOnly }) => ({
      updateProtectedRange: {
        protectedRange: {
          protectedRangeId: id,
          warningOnly: warningOnly || false,
          editors: {
            ...editors,
            users: [...new Set([...(editors.users || []), runningUser])].filter(Boolean)
          }
        },
        fields: 'editors,warningOnly'
      }
    }));
    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId, requestCount: requests.length },
      3
    );
    this._logger.info(`Updated ${updatesArray.length} protected range(s)`);
    return { spreadsheetId: result.spreadsheetId, updatedCount: updatesArray.length };
  }

  protectRanges(
    spreadsheetId: string,
    protectionRequests: RangeProtection | RangeProtection[],
    options: {
      dryRun?: boolean;
      globalEditors?: GoogleAppsScript.Sheets.Schema.Editors;
      onError?: string;
    } = {}
  ) {
    const requestsArray = Array.isArray(protectionRequests)
      ? protectionRequests
      : [protectionRequests];
    const globalEditors = options.globalEditors || {};
    const sheets = this.facade._getCachedSheetMetadata(spreadsheetId);
    this._logger.debug(
      `Protecting ${requestsArray.length} range(s) in spreadsheet: ${spreadsheetId}`
    );

    const requests = requestsArray.map((req) => {
      const gridRange = this.facade._parseRangeToGridRange(req.range, sheets);

      const editors: GoogleAppsScript.Sheets.Schema.Editors = {
        users: [...(req.editors?.users || []), ...(globalEditors.users || [])],
        groups: [...(req.editors?.groups || []), ...(globalEditors.groups || [])],
        domainUsersCanEdit:
          req.editors?.domainUsersCanEdit !== undefined
            ? req.editors.domainUsersCanEdit
            : globalEditors.domainUsersCanEdit
      };

      if (editors.users!.length === 0) {
        delete editors.users;
      }
      if (editors.groups!.length === 0) {
        delete editors.groups;
      }
      if (editors.domainUsersCanEdit === undefined) {
        delete editors.domainUsersCanEdit;
      }

      const protection: GoogleAppsScript.Sheets.Schema.ProtectedRange = {
        range: gridRange,
        description: req.description || '',
        warningOnly: req.warningOnly || false,
        requestingUserCanEdit: true
      };

      if (Object.keys(editors).length > 0) {
        protection.editors = editors;
      }

      return {
        addProtectedRange: {
          protectedRange: protection
        }
      };
    });

    if (options.onError === 'continue') {
      const replies: GoogleAppsScript.Sheets.Schema.Response[] = [];
      const protectedRangeIds: (number | undefined)[] = [];
      const failures: { request: RangeProtection; message: string }[] = [];

      requests.forEach((request, index) => {
        try {
          const result = this.facade._executeWithRetry(
            () => Sheets!.Spreadsheets!.batchUpdate({ requests: [request] }, spreadsheetId),
            { spreadsheetId, requestCount: 1 },
            3
          );
          const reply = result.replies![0];

          replies.push(reply);
          protectedRangeIds.push(reply.addProtectedRange!.protectedRange!.protectedRangeId);
        } catch (error) {
          failures.push({
            request: requestsArray[index],
            message: ((error && (error as Error).message) || String(error)) as string
          });
        }
      });

      this._logger.info(`Successfully created ${protectedRangeIds.length} protected range(s)`);
      return {
        spreadsheetId,
        protectedCount: protectedRangeIds.length,
        protectedRangeIds,
        replies,
        failures
      };
    }

    const result = this.facade._executeWithRetry(
      () => Sheets!.Spreadsheets!.batchUpdate({ requests }, spreadsheetId),
      { spreadsheetId, requestCount: requests.length },
      3
    );
    const protectedRangeIds = result.replies!.map(
      (r) => r.addProtectedRange!.protectedRange!.protectedRangeId
    );
    this._logger.info(`Successfully created ${protectedRangeIds.length} protected range(s)`);
    return {
      spreadsheetId: result.spreadsheetId,
      protectedCount: protectedRangeIds.length,
      protectedRangeIds,
      replies: result.replies
    };
  }
}
