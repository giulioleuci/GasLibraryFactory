import type {
  GoogleLogger,
  GoogleCache,
  GoogleRetryExecutor
} from '../internal/core/GoogleService.js';
/**
 * @file GoogleApiWrapper/src/services/SpreadsheetService.js
 * @description BATCH-FIRST Spreadsheet Service with Advanced Sheets API.
 * @version 4.0 - Refactored using Facade/DynamicDelegation pattern.
 */

import { DynamicDelegation } from '@CoreUtilsLib';
import { GoogleService } from '../internal/core/GoogleService.js';
import { SpreadsheetRangeManager } from '../internal/services-managers/SpreadsheetRangeManager.js';
import { SpreadsheetGridManager } from '../internal/services-managers/SpreadsheetGridManager.js';
import { SpreadsheetMetadataCache } from '../internal/services-managers/SpreadsheetMetadataCache.js';
import { SpreadsheetHybridManager } from '../internal/services-managers/SpreadsheetHybridManager.js';

/**
 * @class SpreadsheetService
 * @extends GoogleService
 * @description Orchestrator for Google Sheets operations. Implements Facade/DynamicDelegation pattern across Range, Grid, Metadata, and Hybrid managers. Optimizes performance via Advanced Sheets API batching and intelligent metadata caching.
 *
 * @property {SpreadsheetMetadataCache} _metadataCache Internal metadata registry.
 * @property {SpreadsheetRangeManager} _rangeManager Logic for cell value mutations.
 * @property {SpreadsheetGridManager} _gridManager Logic for sheet and grid mutations.
 * @property {SpreadsheetHybridManager} _hybridManager Standard API integration logic.
 */
export interface SpreadsheetService
  extends
    Pick<
      SpreadsheetMetadataCache,
      | 'getSpreadsheetMetadata'
      | 'getSheetInfo'
      | '_getCachedSheetMetadata'
      | '_clearSheetMetadataCache'
      | '_parseRangeToGridRange'
      | '_parseCell'
      | '_columnToIndex'
    >,
    Pick<
      SpreadsheetRangeManager,
      'updateRanges' | 'getRanges' | 'appendRows' | 'insertRow' | 'getLastError' | 'clearRanges'
    >,
    Pick<
      SpreadsheetGridManager,
      | 'formatRanges'
      | 'setColumnWidths'
      | 'createSheets'
      | 'deleteSheets'
      | 'deleteRow'
      | 'deleteColumn'
      | 'deleteRows'
      | 'expandSheetGrid'
      | 'getProtectedRanges'
      | 'deleteProtectedRanges'
      | 'updateProtectedRanges'
      | 'protectRanges'
    >,
    Pick<
      SpreadsheetHybridManager,
      | 'createSpreadsheet'
      | 'openStandard'
      | 'getActiveStandard'
      | 'getStandardApp'
      | 'flushBatch'
      | '_verifyAdvancedSheets'
    > {}

export class SpreadsheetService extends GoogleService {
  declare _cachePrefix: string;
  declare _cacheExpirationTime: number;
  declare _dryRun: boolean;
  declare _metadataCache: SpreadsheetMetadataCache;
  declare _rangeManager: SpreadsheetRangeManager;
  declare _gridManager: SpreadsheetGridManager;
  declare _hybridManager: SpreadsheetHybridManager;

  constructor(
    logger: GoogleLogger,
    cache: GoogleCache,
    utils: object,
    exceptionService: GoogleRetryExecutor,
    options: { dryRun?: boolean } = {}
  ) {
    super(logger, cache, utils, exceptionService);
    this._cachePrefix = 'sheets';
    this._cacheExpirationTime = 300;
    this._dryRun = options.dryRun || false;

    // Initialize managers
    this._metadataCache = new SpreadsheetMetadataCache(this);
    this._rangeManager = new SpreadsheetRangeManager(this);
    this._gridManager = new SpreadsheetGridManager(this);
    this._hybridManager = new SpreadsheetHybridManager(this);

    // Delegate methods
    DynamicDelegation.delegateMethods(this, [
      {
        manager: this._metadataCache,
        methods: [
          'getSpreadsheetMetadata',
          'getSheetInfo',
          '_getCachedSheetMetadata',
          '_clearSheetMetadataCache',
          '_parseRangeToGridRange',
          '_parseA1',
          '_parseCell',
          '_columnToIndex'
        ]
      },
      {
        manager: this._rangeManager,
        methods: [
          'updateRanges',
          'getRanges',
          'appendRows',
          'insertRow',
          'getLastError',
          'clearRanges'
        ]
      },
      {
        manager: this._gridManager,
        methods: [
          'formatRanges',
          'setColumnWidths',
          'createSheets',
          'deleteSheets',
          'deleteRow',
          'deleteColumn',
          'deleteRows',
          'expandSheetGrid',
          'getProtectedRanges',
          'deleteProtectedRanges',
          'updateProtectedRanges',
          'protectRanges'
        ]
      },
      {
        manager: this._hybridManager,
        methods: [
          'createSpreadsheet',
          'openStandard',
          'getActiveStandard',
          'getStandardApp',
          'flushBatch',
          '_verifyAdvancedSheets'
        ]
      }
    ]);

    if (this._dryRun) {
      this._logger.debug('[DRY-RUN] SpreadsheetService initialized in dry-run mode.');
    }
  }

  /**
   * @private
   * @description Resolves dry-run status for current operation.
   * @param {Object} [options={}] Operation-level dryRun override.
   * @returns {boolean}
   */
  _isDryRun(options: { dryRun?: boolean } = {}) {
    if (typeof options.dryRun === 'boolean') {
      return options.dryRun;
    }
    return this._dryRun;
  }
}
