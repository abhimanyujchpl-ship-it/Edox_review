/**
 * Server-Side Pagination Middleware & Utilities
 * Provides consistent pagination across all data APIs.
 */

/**
 * Default pagination configuration
 */
const PAGINATION_DEFAULTS = {
  page: 1,
  limit: 100,
  maxLimit: 1000,
  defaultSort: 'id',
  defaultOrder: 'DESC',
};

/**
 * Middleware to parse pagination parameters from request
 */
const paginationMiddleware = (req, res, next) => {
  const page = Math.max(1, parseInt(req.query.page) || PAGINATION_DEFAULTS.page);
  const requestedLimit = parseInt(req.query.limit) || PAGINATION_DEFAULTS.limit;
  const limit = Math.min(requestedLimit, PAGINATION_DEFAULTS.maxLimit);
  const offset = (page - 1) * limit;
  
  // Sort parameters
  const sortBy = req.query.sortBy || PAGINATION_DEFAULTS.defaultSort;
  const sortOrder = (req.query.sortOrder || PAGINATION_DEFAULTS.defaultOrder).toUpperCase();
  const validOrder = ['ASC', 'DESC'].includes(sortOrder) ? sortOrder : 'DESC';
  
  // Search/filter parameters
  const search = req.query.search || '';
  const filters = {};
  
  // Parse filter parameters (filter_fieldName=value)
  Object.keys(req.query).forEach(key => {
    if (key.startsWith('filter_')) {
      const field = key.replace('filter_', '');
      filters[field] = req.query[key];
    }
  });
  
  // Attach pagination info to request
  req.pagination = {
    page,
    limit,
    offset,
    sortBy,
    sortOrder: validOrder,
    search,
    filters,
  };
  
  next();
};

/**
 * Build pagination SQL clauses
 * @param {Object} pagination - Pagination parameters
 * @param {Object} options - Column mappings and allowed sort fields
 * @returns {Object} SQL clauses and parameters
 */
const buildPaginationSQL = (pagination, options = {}) => {
  const {
    allowedSortFields = ['id', 'created_at'],
    columnMappings = {},
    searchFields = [],
  } = options;
  
  const { page, limit, offset, sortBy, sortOrder, search, filters } = pagination;
  
  let whereClauses = [];
  let params = [];
  let paramIndex = 1;
  
  // Handle search across multiple fields
  if (search && searchFields.length > 0) {
    const searchClauses = searchFields.map(field => {
      const column = columnMappings[field] || field;
      return `${column}::text ILIKE $${paramIndex}`;
    });
    whereClauses.push(`(${searchClauses.join(' OR ')})`);
    params.push(`%${search}%`);
    paramIndex++;
  }
  
  // Handle filters
  Object.entries(filters).forEach(([field, value]) => {
    const column = columnMappings[field] || field;
    if (value === 'null' || value === 'NULL') {
      whereClauses.push(`${column} IS NULL`);
    } else if (value === 'notnull' || value === 'NOTNULL') {
      whereClauses.push(`${column} IS NOT NULL`);
    } else {
      whereClauses.push(`${column} = $${paramIndex}`);
      params.push(value);
      paramIndex++;
    }
  });
  
  // Validate sort field
  const safeSortBy = allowedSortFields.includes(sortBy) 
    ? (columnMappings[sortBy] || sortBy) 
    : 'id';
  
  return {
    whereClause: whereClauses.length > 0 ? `AND ${whereClauses.join(' AND ')}` : '',
    orderClause: `ORDER BY ${safeSortBy} ${sortOrder}`,
    limitClause: `LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
    params: [...params, limit, offset],
    paramOffset: paramIndex,
  };
};

/**
 * Build paginated response object
 * @param {Array} data - Result data
 * @param {number} totalCount - Total record count
 * @param {Object} pagination - Pagination parameters
 * @returns {Object} Structured paginated response
 */
const buildPaginatedResponse = (data, totalCount, pagination) => {
  const { page, limit } = pagination;
  const totalPages = Math.ceil(totalCount / limit);
  
  return {
    success: true,
    data: {
      records: data,
      pagination: {
        page,
        limit,
        totalRecords: totalCount,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    },
  };
};

/**
 * Keyset pagination builder (more efficient for large datasets)
 * Uses cursor-based pagination instead of offset
 */
const buildKeysetPagination = (pagination, options = {}) => {
  const {
    cursorField = 'id',
    cursorValue = null,
    direction = 'next', // 'next' or 'prev'
  } = options;
  
  const { limit, sortOrder } = pagination;
  
  let cursorClause = '';
  const params = [];
  let paramIndex = 1;
  
  if (cursorValue !== null) {
    const operator = direction === 'next' 
      ? (sortOrder === 'DESC' ? '<' : '>') 
      : (sortOrder === 'DESC' ? '>' : '<');
    cursorClause = `AND ${cursorField} ${operator} $${paramIndex++}`;
    params.push(cursorValue);
  }
  
  return {
    cursorClause,
    limitClause: `LIMIT $${paramIndex}`,
    params: [...params, limit + 1], // Fetch one extra to check if more exist
    paramOffset: paramIndex,
  };
};

/**
 * Build keyset paginated response
 */
const buildKeysetResponse = (data, pagination, cursorField = 'id') => {
  const { limit } = pagination;
  const hasMore = data.length > limit;
  const records = hasMore ? data.slice(0, limit) : data;
  
  return {
    success: true,
    data: {
      records,
      pagination: {
        hasMore,
        nextCursor: records.length > 0 ? records[records.length - 1][cursorField] : null,
        prevCursor: records.length > 0 ? records[0][cursorField] : null,
        limit,
      },
    },
  };
};

/**
 * Get total count efficiently with caching hint
 * For very large tables, consider using approximate counts
 */
const getTotalCount = async (pool, tableName, baseCondition, params = []) => {
  const query = `SELECT COUNT(*) as count FROM ${tableName} WHERE ${baseCondition || '1=1'}`;
  const result = await pool.query(query, params);
  return parseInt(result.rows[0].count);
};

/**
 * Get approximate count for very large tables (fast but not exact)
 * Uses PostgreSQL statistics
 */
const getApproximateCount = async (pool, tableName) => {
  const query = `
    SELECT reltuples::bigint AS estimate
    FROM pg_class
    WHERE relname = $1
  `;
  const result = await pool.query(query, [tableName]);
  return result.rows[0]?.estimate || 0;
};

/**
 * Paginated query executor
 * Handles the entire paginated query flow
 */
const executePaginatedQuery = async (pool, options) => {
  const {
    baseQuery,      // SELECT columns FROM table
    countQuery,     // SELECT COUNT(*) FROM table (optional, will be generated)
    baseCondition,  // WHERE clause without 'WHERE'
    baseParams,     // Parameters for base condition
    pagination,
    paginationOptions,
    useApproximateCount = false,
    tableName = null,
  } = options;
  
  const { whereClause, orderClause, limitClause, params } = 
    buildPaginationSQL(pagination, paginationOptions);
  
  // Build full query
  const fullCondition = baseCondition ? `WHERE ${baseCondition} ${whereClause}` : 
    (whereClause ? `WHERE 1=1 ${whereClause}` : '');
  
  const dataQuery = `${baseQuery} ${fullCondition} ${orderClause} ${limitClause}`;
  const allParams = [...(baseParams || []), ...params];
  
  // Execute data query
  const dataResult = await pool.query(dataQuery, allParams);
  
  // Get count
  let totalCount;
  if (useApproximateCount && tableName) {
    totalCount = await getApproximateCount(pool, tableName);
  } else {
    const countSQL = countQuery || 
      `SELECT COUNT(*) FROM (${baseQuery} ${fullCondition}) as count_query`;
    const countParams = baseParams || [];
    // Add WHERE clause params if any
    const whereParams = params.slice(0, -2); // Remove LIMIT and OFFSET params
    const countResult = await pool.query(countSQL.replace(limitClause, '').replace(orderClause, ''), 
      [...countParams, ...whereParams]);
    totalCount = parseInt(countResult.rows[0].count);
  }
  
  return buildPaginatedResponse(dataResult.rows, totalCount, pagination);
};

module.exports = {
  PAGINATION_DEFAULTS,
  paginationMiddleware,
  buildPaginationSQL,
  buildPaginatedResponse,
  buildKeysetPagination,
  buildKeysetResponse,
  getTotalCount,
  getApproximateCount,
  executePaginatedQuery,
};
