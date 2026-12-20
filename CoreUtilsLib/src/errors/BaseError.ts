/**
 * @file CoreUtilsLib/src/BaseError.js
 * @description Base error class providing standardized error handling across all libraries.
 * Eliminates duplicate stack trace capture and serialization code.
 * @version 1.0.0
 */

/**
 * Base standardized error class for all GasLibraryFactory custom exceptions.
 * @class BaseError
 * @extends Error
 */
export type ErrorContext = Record<string, unknown>;
type StackTraceConstructor = ErrorConstructor & {
  captureStackTrace?: (target: Error, constructor?: Function) => void;
};

export interface SerializedError<Context = ErrorContext | null> {
  name: string;
  message: string;
  context: Context;
  timestamp: string;
  originalError?: { name: string; message: string; stack?: string } | null;
  stack?: string | undefined;
}

export class BaseError<Context = ErrorContext | null> extends Error {
  declare context: Context;
  declare timestamp: string;
  declare originalError: Error | null;
  /**
   * Initialize BaseError with message, metadata context, and optional cause chaining.
   * @param {string} message - Error description.
   * @param {Object} [context={}] - Metadata for diagnostic tracking.
   * @param {Error} [originalError=null] - Upstream exception being wrapped.
   */
  constructor(
    message: string,
    context: Context = {} as Context,
    originalError: Error | null = null
  ) {
    super(message);

    /**
     * The name of the error class.
     * @type {string}
     */
    this.name = this.constructor.name;

    /**
     * Additional context/metadata for the error.
     * @type {Object}
     */
    this.context = context;

    /**
     * ISO timestamp when the error occurred.
     * @type {string}
     */
    this.timestamp = new Date().toISOString();

    /**
     * The original error that was caught (for error chaining).
     * @type {Error|null}
     */
    this.originalError = originalError;

    // Capture stack trace, excluding the constructor from the trace
    if ((Error as StackTraceConstructor).captureStackTrace) {
      (Error as StackTraceConstructor).captureStackTrace!(this, this.constructor);
    }
  }

  /**
   * Message of any thrown value: `Error.message`, else `String(value)`.
   * @param {*} error Caught value.
   * @returns {string} Human-readable message.
   */
  static messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  /**
   * Gets the original error message if one exists.
   *
   * @returns {string|null} The original error message or null
   */
  get originalMessage() {
    return this.originalError ? this.originalError.message : null;
  }

  /**
   * Checks if this error wraps another error.
   *
   * @returns {boolean} True if an original error exists
   */
  get hasOriginalError() {
    return this.originalError !== null;
  }

  /**
   * Serialize error state to a plain object for logging or transport.
   * @returns {Object} JSON-compatible representation including name, message, context, and stack.
   */
  toJSON(): SerializedError<Context> {
    return {
      name: this.name,
      message: this.message,
      context: this.context,
      timestamp: this.timestamp,
      originalError: this.originalError
        ? {
            name: this.originalError.name,
            message: this.originalError.message,
            stack: this.originalError.stack
          }
        : null,
      stack: this.stack
    };
  }

  /**
   * Generate a formatted string including error type, message, and serialized context.
   * @returns {string} Human-readable error summary.
   */
  toString() {
    let result = `${this.name}: ${this.message}`;

    if (this.context && Object.keys(this.context).length > 0) {
      result += '\nContext: ' + JSON.stringify(this.context, null, 2);
    }

    if (this.originalError) {
      result += `\nCaused by: ${this.originalError.name}: ${this.originalError.message}`;
    }

    return result;
  }

  /**
   * Create a shallow clone of the error with additional merged metadata.
   * @param {Object} additionalContext - New metadata to append to existing context.
   * @returns {BaseError} New instance with updated context and preserved stack trace.
   */
  withContext(additionalContext: ErrorContext): BaseError {
    const mergedContext = { ...this.context, ...additionalContext };
    const newError = new (this.constructor as typeof BaseError)(
      this.message,
      mergedContext,
      this.originalError
    );
    newError.stack = this.stack; // Preserve original stack
    return newError;
  }

  /**
   * Static factory method to wrap any error as a BaseError.
   *
   * If the error is already a BaseError, returns it unchanged.
   * Otherwise, wraps it in a new BaseError with the original as the cause.
   *
   * @param {Error|*} error - The error to wrap
   * @param {Object} [context={}] - Additional context to add
   * @returns {BaseError} A BaseError instance
   *
   * @example
   * try {
   *   riskyOperation();
   * } catch (error) {
   *   const wrapped = BaseError.wrap(error, { operation: 'riskyOperation' });
   *   logger.error(wrapped.toJSON());
   * }
   */
  static wrap<Context>(error: BaseError<Context>): BaseError<Context>;
  static wrap<Context>(
    error: BaseError<Context>,
    context: ErrorContext
  ): BaseError<Context | ErrorContext | null>;
  static wrap(error: unknown, context?: ErrorContext): BaseError;
  static wrap(error: unknown, context: ErrorContext = {}): BaseError<unknown> {
    if (error instanceof BaseError) {
      return Object.keys(context).length > 0 ? error.withContext(context) : error;
    }

    // Handle non-Error throws
    if (!(error instanceof Error)) {
      return new BaseError(String(error), context);
    }

    return new BaseError(error.message, context, error);
  }
}

/**
 * Exception for parameter or schema validation failures.
 * @class ValidationError
 * @extends BaseError
 */
export class ValidationError extends BaseError {
  declare field: string | null;
  declare value: unknown;
  /**
   * Initialize ValidationError with specific field and value identifiers.
   * @param {string} message - Validation failure reason.
   * @param {string} [field=null] - Identifier of the invalid property.
   * @param {*} [value=undefined] - The value that failed validation.
   * @param {Object} [context={}] - Additional diagnostic metadata.
   */
  constructor(
    message: string,
    field: string | null = null,
    value: unknown = undefined,
    context: ErrorContext = {}
  ) {
    super(message, { ...context, field, value });
    this.field = field;
    this.value = value;
  }
}

/**
 * Exception for missing or malformed library/service configuration.
 * @class ConfigurationError
 * @extends BaseError
 */
export class ConfigurationError extends BaseError {
  declare configKey: string | null;
  /**
   * Initialize ConfigurationError with the problematic configuration key.
   * @param {string} message - Configuration failure reason.
   * @param {string} [configKey=null] - Identifier of the missing/invalid setting.
   * @param {Object} [context={}] - Additional diagnostic metadata.
   */
  constructor(message: string, configKey: string | null = null, context: ErrorContext = {}) {
    super(message, { ...context, configKey });
    this.configKey = configKey;
  }
}

/**
 * Exception for failed functional operations with recovery indicators.
 * @class OperationError
 * @extends BaseError
 */
export class OperationError extends BaseError {
  declare operation: string | null;
  declare recoverable: boolean;
  /**
   * Initialize OperationError with operation type and recoverability flag.
   * @param {string} message - Operational failure reason.
   * @param {string} [operation=null] - Name of the failing functional process.
   * @param {boolean} [recoverable=true] - Flag indicating if retry or fallback is viable.
   * @param {Object} [context={}] - Additional diagnostic metadata.
   * @param {Error} [originalError=null] - Upstream exception being wrapped.
   */
  constructor(
    message: string,
    operation: string | null = null,
    recoverable = true,
    context: ErrorContext = {},
    originalError: Error | null = null
  ) {
    super(message, { ...context, operation, recoverable }, originalError);
    this.operation = operation;
    this.recoverable = recoverable;
  }
}
