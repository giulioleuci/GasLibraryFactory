import type { Entity } from './Entity.js';
import type {
  DomainRecord,
  DomainLogger,
  EntityId,
  EntityFactory,
  PersistenceRow,
  RepositoryDatabase,
  RepositoryTable,
  RepositoryCache,
  RepositoryRetry,
  RepositoryOptions,
  QuerySpecification,
  MapperProtocol,
  QueryTranslatorProtocol,
  DryRunEntity
} from './internal/contracts.js';
import { EntityNotFoundException } from './internal/errors/EntityNotFoundException.js';
import { DomainException } from './internal/errors/DomainException.js';
import { EntityMapper } from './internal/mapping/EntityMapper.js';
import { HydrationService } from './internal/mapping/HydrationService.js';
import { QueryTranslator } from './internal/query/QueryTranslator.js';
import { LoggerService } from '@CoreUtilsLib';

/**
 * Abstract base class for domain repositories, coordinating CRUD operations, specification-based querying, and entity mapping.
 * @abstract
 * @class
 */
export class Repository<E extends Entity = Entity> {
  declare database: RepositoryDatabase;
  declare tableName: string;
  declare EntityClass: EntityFactory<E>;
  declare logger: DomainLogger;
  declare cache: RepositoryCache | null;
  declare _allCache: E[] | null;
  declare exceptionService: RepositoryRetry | null;
  declare _dryRun: boolean;
  declare entityMapper: MapperProtocol;
  declare hydrationService: HydrationService;
  declare queryTranslator: QueryTranslatorProtocol;
  declare _table: RepositoryTable;
  /**
   * Initializes repository with database dependencies and service facades.
   * @param {Object} database SheetDBLib database instance.
   * @param {string} tableName target table identifier.
   * @param {Function} EntityClass Constructor for domain entities.
   * @param {Object|null} [logger] Optional diagnostic logger.
   * @param {Object|null} [cache] Optional hydration cache.
   * @param {Object|null} [exceptionService] Optional resilience engine.
   * @param {Object} [options={}] Configuration overrides.
   * @param {boolean} [options.dryRun=false] Enable simulation mode.
   * @throws {TypeError} If attempting to instantiate the abstract class directly.
   */
  constructor(
    database: RepositoryDatabase,
    tableName: string,
    EntityClass: EntityFactory<E>,
    logger: DomainLogger | null = null,
    cache: RepositoryCache | null = null,
    exceptionService: RepositoryRetry | null = null,
    options: RepositoryOptions = {}
  ) {
    if (new.target === Repository) {
      throw new TypeError('Cannot construct Repository instances directly - must use a subclass');
    }

    this.database = database;
    this.tableName = tableName;
    this.EntityClass = EntityClass;
    this.logger = logger || new LoggerService();
    this.cache = cache;
    this._allCache = null;
    this.exceptionService = exceptionService;

    /**
     * Global dry-run mode flag.
     * When true, save/delete operations simulate actions without persisting.
     * @private
     * @type {boolean}
     */
    this._dryRun = options.dryRun || false;

    if (this._dryRun) {
      this.logger.debug(
        `[DRY-RUN] Repository for ${tableName} initialized in dry-run mode. Changes will not be persisted.`
      );
    }

    // Initialize services
    this.entityMapper = new EntityMapper(this.logger);
    this.hydrationService = new HydrationService(this.entityMapper, this.logger);
    this.queryTranslator = new QueryTranslator(this.logger);

    // Get table reference
    this._table = this._getTable();
  }

  /**
   * Evaluates if operations should be simulated based on instance state or method overrides.
   * @private
   * @param {Object} [options={}] Call-specific options.
   * @returns {boolean} True if simulation mode is active.
   */
  _isDryRun(options: RepositoryOptions = {}) {
    if (typeof options.dryRun === 'boolean') {
      return options.dryRun;
    }
    return this._dryRun;
  }

  /**
   * Resolves the primary table service from the database container.
   * @private
   * @returns {Object} Table interface for persistence operations.
   * @throws {DomainException} If database is invalid or table does not exist.
   */
  _getTable() {
    if (!this.database || !this.database.tables) {
      throw new DomainException(
        'Invalid database instance - must be a SheetDBLib DatabaseService',
        { tableName: this.tableName }
      );
    }

    const table = this.database.tables[this.tableName];
    if (!table) {
      throw new DomainException(`Table "${this.tableName}" not found in database`, {
        tableName: this.tableName
      });
    }

    return table;
  }

  /**
   * Wraps an operation in transient error handling logic if ExceptionService is available.
   * @private
   * @param {Function} operation Logical block to execute.
   * @param {number} [maxRetries=3] Maximum attempt limit.
   * @returns {*} Result of the logical block execution.
   */
  _executeWithRetry<T>(operation: () => T, maxRetries = 3): T {
    if (this.exceptionService && typeof this.exceptionService.executeWithRetry === 'function') {
      return this.exceptionService.executeWithRetry(operation, {}, maxRetries);
    }
    return operation();
  }

  /**
   * Drops rows whose primary-key cell is blank (e.g. a checkbox column pre-filled below the
   * data makes SheetDBLib return a row that has no identity). Such rows are never entities.
   * @private
   * @param {Array<Object>} rows Raw table rows.
   * @returns {Array<Object>} Rows with a non-blank primary key.
   */
  _withKey(rows: PersistenceRow[]) {
    const key = this._table.getKeyField?.();
    if (!key) {
      return rows;
    }
    return rows.filter((row) => {
      const value = row[key];
      return value !== null && value !== undefined && String(value).trim() !== '';
    });
  }

  /**
   * Retrieves all entities satisfying the provided domain specification.
   * @param {Object} specification Criteria for filtering entities.
   * @returns {Array<Object>} Collection of hydrated domain entities.
   * @throws {DomainException} If specification is invalid.
   */
  find(specification: QuerySpecification<E>): E[] {
    return this._executeWithRetry(() => {
      if (!specification) {
        throw new DomainException('Specification cannot be null or undefined');
      }

      let rows: PersistenceRow[];

      // Validate if specification can be translated to query
      const validation = this.queryTranslator.validate(specification);

      if (validation.valid) {
        // Use database filtering
        const query = this.database.select(['*']).from(this.tableName);
        this.queryTranslator.translate(specification, query, validation);
        rows = this._withKey(query.execute());
      } else {
        // Load all and filter in-memory
        rows = this._withKey(this._table.getAllRows());
        const entities = this.hydrationService.hydrateMany(rows, this.EntityClass);
        return entities.filter((entity) => specification.isSatisfiedBy!(entity));
      }

      return this.hydrationService.hydrateMany(rows, this.EntityClass);
    });
  }

  /**
   * Retrieves the first entity satisfying the domain specification.
   * @param {Object} specification Criteria for filtering.
   * @returns {Object|null} First matching entity instance or null.
   */
  findOne(specification: QuerySpecification<E>): E | null {
    const results = this.find(specification);
    return results.length > 0 ? results[0] : null;
  }

  /**
   * Retrieves a single entity by its primary unique identifier with cache-first lookup.
   * @param {string} id Unique entity identifier.
   * @returns {Object|null} Hydrated entity or null if not found.
   */
  findById(id: EntityId): E | null {
    return this._executeWithRetry(() => {
      // Check cache first
      if (this.cache) {
        const cacheKey = `${this.tableName}:${id}`;
        const cached = this.cache.get(cacheKey);
        if (cached) {
          const data = JSON.parse(cached as string);
          const entity = this.hydrationService.hydrate(data, this.EntityClass);
          this.hydrationService.storeOriginalData(entity, data);
          return entity;
        }
      }

      const row = this._table.getByPK(id);
      if (!row) {
        return null;
      }

      // Store in cache
      if (this.cache) {
        const cacheKey = `${this.tableName}:${id}`;
        this.cache.put(cacheKey, JSON.stringify(row), 300); // 5 minutes
      }

      const entity = this.hydrationService.hydrate(row, this.EntityClass);
      this.hydrationService.storeOriginalData(entity, row);
      return entity;
    });
  }

  /**
   * Retrieves entity by ID or throws if non-existent.
   * @param {string} id Unique entity identifier.
   * @returns {Object} Hydrated entity instance.
   * @throws {EntityNotFoundException} If no record matches the identifier.
   */
  findByIdOrFail(id: EntityId): E {
    const entity = this.findById(id);
    if (!entity) {
      throw new EntityNotFoundException(this.EntityClass.name, id);
    }
    return entity;
  }

  /**
   * Retrieves every record from the target table as hydrated entities.
   * @returns {Array<Object>} Collection of all entities in the repository.
   */
  findAll(): E[] {
    return this._executeWithRetry(() => {
      const rows = this._withKey(this._table.getAllRows());
      return this.hydrationService.hydrateMany(rows, this.EntityClass);
    });
  }

  /**
   * `findAll()` memoized per repository instance, for small stable lookup tables.
   * Dropped by any write through this repository, or by `clearAllCached()`; writes
   * made by other instances or directly on the sheet are not seen until then.
   * @returns {Array<Object>} The cached entity list (do not mutate it).
   */
  findAllCached(): E[] {
    return (this._allCache ??= this.findAll());
  }

  /** Drops the `findAllCached()` memo. */
  clearAllCached() {
    this._allCache = null;
  }

  /**
   * Verifies if at least one entity satisfies the specified criteria.
   * @param {Object} specification Criteria to test.
   * @returns {boolean} True if any matches are found.
   */
  exists(specification: QuerySpecification<E>) {
    return this.findOne(specification) !== null;
  }

  /**
   * Returns the total number of entities satisfying the specification.
   * @param {Object} specification Criteria for counting.
   * @returns {number} Count of matching records.
   */
  count(specification: QuerySpecification<E>) {
    const results = this.find(specification);
    return results.length;
  }

  /**
   * Persists entity state via insertion or update, managing timestamps and dirty tracking.
   * @param {Object} entity Domain entity to persist.
   * @param {Object} [options={}] Operation configuration.
   * @returns {Object} The persisted entity with updated metadata.
   * @throws {ValidationException} If entity fails domain rules.
   */
  save(entity: E, options: RepositoryOptions = {}): E | DryRunEntity {
    this._allCache = null;
    return this._executeWithRetry(() => {
      // Validate entity
      entity.validateOrThrow();

      const data = this.hydrationService.dehydrate(entity);

      // Check for dry-run mode
      if (this._isDryRun(options)) {
        const operation = entity.id ? 'update' : 'insert';
        const simulatedId = entity.id || `dry-run-${Date.now()}`;
        this.logger.debug(
          `[DRY-RUN] Would ${operation} ${this.EntityClass.name}${entity.id ? ` with ID: ${entity.id}` : ''}`
        );

        return {
          ...entity,
          id: simulatedId,
          dryRun: true
        } as DryRunEntity;
      }

      if (entity.id) {
        // Update existing entity (TableService will perform dirty checking to skip unnecessary API calls)
        this._table.updateRowById(entity.id, data);
        this.logger.debug(`Updated ${this.EntityClass.name} with ID: ${entity.id}`);
      } else {
        // Insert new entity
        const newRow = this._table.insertRow(data);
        entity.id = newRow!.id;
        this.logger.debug(`Inserted new ${this.EntityClass.name} with ID: ${entity.id}`);
      }

      // Save to database
      this.database.save();

      // Clear dirty fields and store new original data
      this.hydrationService.clearDirtyFields(entity);
      this.hydrationService.storeOriginalData(entity, data);

      // Clear cache if available
      if (this.cache) {
        this._clearCache(entity.id);
      }

      return entity;
    });
  }

  /**
   * Executes batch persistence for multiple entities with bulk-insert optimization for new records.
   * @param {Array<Object>} entities Collection of entities to save.
   * @returns {Array<Object>} Collection of successfully persisted entities.
   */
  saveMany(entities: E[] | null | undefined): E[] {
    this._allCache = null;
    return this._executeWithRetry(() => {
      // Return early if empty array
      if (!entities || entities.length === 0) {
        return [];
      }

      // Validate all entities first before saving any
      for (const entity of entities) {
        entity.validateOrThrow();
      }

      // OPTIMIZATION: Separate new entities from existing ones
      const newEntities = entities.filter((e) => !e.id);
      const existingEntities = entities.filter((e) => e.id);

      const savedEntities: E[] = [];

      // OPTIMIZATION: Use bulk insert for new entities
      if (newEntities.length > 0) {
        const newData = newEntities.map((entity) => this.hydrationService.dehydrate(entity));

        // Use insertRows for bulk insert (single I/O operation)
        const insertedRows = this._table.insertRows!(newData);

        // Update entity IDs with generated IDs from insertedRows
        for (let i = 0; i < newEntities.length; i++) {
          const entity = newEntities[i];
          entity.id = insertedRows[i].id;

          // Clear dirty fields and store new original data
          this.hydrationService.clearDirtyFields(entity);
          this.hydrationService.storeOriginalData(entity, insertedRows[i]);

          savedEntities.push(entity);
        }

        this.logger.debug(
          `Bulk inserted ${newEntities.length} new ${this.EntityClass.name} entities`
        );
      }

      // Update existing entities individually (can't be easily batched due to different IDs)
      for (const entity of existingEntities) {
        const data = this.hydrationService.dehydrate(entity);
        this._table.updateRowById(entity.id, data);

        // Clear dirty fields and store new original data
        this.hydrationService.clearDirtyFields(entity);
        this.hydrationService.storeOriginalData(entity, data);

        savedEntities.push(entity);
      }

      if (existingEntities.length > 0) {
        this.logger.debug(
          `Updated ${existingEntities.length} existing ${this.EntityClass.name} entities`
        );
      }

      // Save to database once
      this.database.save();

      // Clear cache if available
      if (this.cache) {
        for (const entity of savedEntities) {
          this._clearCache(entity.id);
        }
      }

      return savedEntities;
    });
  }

  /**
   * Performs a partial update on specific entity fields, minimizing I/O and API calls.
   * @param {Object} entity Target entity instance (must have ID).
   * @param {Object} changes Set of attributes to modify.
   * @returns {Object} The patched and re-validated entity.
   * @throws {DomainException} If entity lacks a valid identifier.
   */
  patch(entity: E, changes: Partial<E>): E {
    this._allCache = null;
    return this._executeWithRetry(() => {
      if (!entity.id) {
        throw new DomainException('Cannot patch entity without ID - save it first');
      }

      // Apply changes to entity
      for (const [key, value] of Object.entries(changes)) {
        if (Object.prototype.hasOwnProperty.call(entity, key)) {
          (entity as DomainRecord)[key] = value;
        }
      }

      // Validate entity after applying changes
      entity.validateOrThrow();

      // Use patchRow for efficient sparse update
      const updatedRow = this._table.patchRow!(entity.id, changes);

      // Clear dirty fields and store new original data
      this.hydrationService.clearDirtyFields(entity);
      this.hydrationService.storeOriginalData(entity, updatedRow);

      this.logger.debug(`Patched ${this.EntityClass.name} with ID: ${entity.id}`);

      // Save to database
      this.database.save();

      // Clear cache if available
      if (this.cache) {
        this._clearCache(entity.id);
      }

      return entity;
    });
  }

  /**
   * Performs partial update on a record identified by its unique ID.
   * @param {string} id Unique entity identifier.
   * @param {Object} changes Set of attributes to modify.
   * @returns {Object} The updated domain entity.
   */
  patchById(id: EntityId, changes: Partial<E>): E {
    const entity = this.findByIdOrFail(id);
    return this.patch(entity, changes);
  }

  /**
   * Removes an entity instance from the persistent store.
   * @param {Object} entity Target entity to remove.
   * @throws {DomainException} If entity lacks a valid identifier.
   */
  delete(entity: E) {
    this._allCache = null;
    if (!entity.id) {
      throw new DomainException('Cannot delete entity without ID');
    }
    this.deleteById(entity.id);
  }

  /**
   * Removes a record from the persistent store using its unique identifier.
   * @param {string} id Unique entity identifier.
   */
  deleteById(id: EntityId) {
    this._allCache = null;
    this._executeWithRetry(() => {
      this._table.deleteRowById(id);
      this.database.save();
      this.logger.debug(`Deleted ${this.EntityClass.name} with ID: ${id}`);

      // Clear cache if available
      if (this.cache) {
        this._clearCache(id);
      }
    });
  }

  /**
   * Removes multiple entities from the persistent store in a batch operation.
   * @param {Array<Object>} entities Collection of entities to remove.
   */
  deleteMany(entities: E[] | null | undefined) {
    this._allCache = null;
    this._executeWithRetry(() => {
      // Return early if empty array
      if (!entities || entities.length === 0) {
        return;
      }

      for (const entity of entities) {
        if (!entity.id) {
          throw new DomainException('Cannot delete entity without ID');
        }
        this._table.deleteRowById(entity.id);
      }

      // Save to database once
      this.database.save();
      this.logger.debug(`Deleted ${entities.length} ${this.EntityClass.name} entities`);

      // Clear cache if available
      if (this.cache) {
        for (const entity of entities) {
          this._clearCache(entity.id);
        }
      }
    });
  }

  /**
   * Synchronizes entity state with the current data in the persistent store.
   * @param {Object} entity Entity instance to refresh.
   * @returns {Object} The synchronized entity instance.
   * @throws {EntityNotFoundException} If the record no longer exists in the store.
   */
  refresh(entity: E): E {
    if (!entity.id) {
      throw new DomainException('Cannot refresh entity without ID');
    }

    const freshData = this._table.getByPK(entity.id);
    if (!freshData) {
      throw new EntityNotFoundException(this.EntityClass.name, entity.id);
    }

    this.hydrationService.refresh(entity, freshData);
    return entity;
  }

  /**
   * Clears the cache for this repository.
   * @private
   */
  _clearCache(entityId: EntityId) {
    if (this.cache && typeof this.cache.remove === 'function') {
      if (entityId) {
        const cacheKey = `${this.tableName}:${entityId}`;
        this.cache.remove(cacheKey);
      }
    }
  }

  /**
   * Returns the low-level TableService instance managed by the repository.
   * @returns {Object} Active table service.
   */
  getTable() {
    return this._table;
  }

  /**
   * Returns the entity constructor used by this repository.
   * @returns {Function} Entity class constructor.
   */
  getEntityClass() {
    return this.EntityClass;
  }

  /**
   * Returns the name of the target table in the database.
   * @returns {string} Table identifier.
   */
  getTableName() {
    return this.tableName;
  }
}
