# OpenTelemetry Logging Guide

## Overview

Your application now exports both **traces** and **logs** to the observability platform using OpenTelemetry. Logs are automatically correlated with traces when they occur within the same request context.

## Using the Logger

### Basic Usage

Import the logger in any file:

```javascript
import logger from './logger.js';

// Log at different severity levels
logger.debug('Detailed debugging information', { userId: '123' });
logger.info('Normal operational message', { action: 'user_login' });
logger.warn('Warning condition', { memoryUsage: '85%' });
logger.error('Error occurred', { error: err.message, stack: err.stack });
logger.fatal('Critical system failure', { component: 'database' });
```

### Log Attributes

Add structured attributes to make logs searchable:

```javascript
logger.info('User authenticated', {
  userId: user.id,
  email: user.email,
  method: 'oauth',
  provider: 'google',
  timestamp: Date.now()
});
```

### Best Practices

1. **Use Appropriate Severity Levels:**
   - `debug`: Verbose development information
   - `info`: Normal operational events
   - `warn`: Unexpected but handled situations
   - `error`: Errors that need attention
   - `fatal`: Critical failures requiring immediate action

2. **Include Contextual Attributes:**
   ```javascript
   logger.error('API request failed', {
     endpoint: '/api/vehicles',
     method: 'GET',
     statusCode: 500,
     error: err.message,
     userId: req.user?.id
   });
   ```

3. **Avoid Logging Sensitive Data:**
   - Never log passwords, tokens, or API keys
   - Be careful with PII (personally identifiable information)
   - Sanitize error messages that might contain sensitive info

4. **Use Structured Logging:**
   ```javascript
   // Good - structured and searchable
   logger.info('Order placed', {
     orderId: order.id,
     amount: order.total,
     currency: 'USD',
     itemCount: order.items.length
   });

   // Not ideal - string concatenation
   logger.info(`Order ${order.id} placed for $${order.total}`);
   ```

## Integration with Express Routes

Example of using the logger in your Express routes:

```javascript
import logger from './logger.js';

app.get('/api/vehicles', async (req, res) => {
  logger.info('Fetching vehicles', {
    userId: req.user?.email,
    requestId: req.headers['x-request-id']
  });

  try {
    const vehicles = await getVehicles();
    logger.info('Vehicles fetched successfully', {
      count: vehicles.length,
      userId: req.user?.email
    });
    res.json(vehicles);
  } catch (error) {
    logger.error('Failed to fetch vehicles', {
      error: error.message,
      stack: error.stack,
      userId: req.user?.email
    });
    res.status(500).json({ error: 'Failed to fetch vehicles' });
  }
});
```

## Viewing Logs in Grafana

1. **Navigate to Loki or your logs datasource**
2. **Query by service name:**
   ```
   {service_name="porsche-ev-insights-server"}
   ```

3. **Filter by severity:**
   ```
   {service_name="porsche-ev-insights-server"} | severity="ERROR"
   ```

4. **Search for specific attributes:**
   ```
   {service_name="porsche-ev-insights-server"} | json | userId="123"
   ```

5. **Correlate with traces:**
   - Logs emitted during a traced request will include trace_id and span_id
   - You can jump directly from a log entry to its trace context

## Configuration

Logs are configured in `tracing.js` alongside traces:
- **Exporter:** gRPC to observability endpoint
- **Authentication:** Bearer token (same as traces)
- **Batching:** Logs are batched before export for efficiency
- **Resource Attributes:** Same service.name, service.version, etc.

## Testing

Run the test script to verify logging is working:

```bash
node test-logger.js
```

Check your observability platform for the test log entries.

## Troubleshooting

### Logs not appearing?

1. Check server logs for export errors:
   ```bash
   grep -i "log.*error" /tmp/server-logs-final.log
   ```

2. Verify connections:
   ```bash
   lsof -n -P -i -a -p $(lsof -ti :3001) | grep ":443"
   ```
   You should see at least 2 connections (one for traces, one for logs)

3. Check bearer token is valid in `.env`

### Performance concerns?

- Logs are batched to reduce overhead
- Adjust batch size/interval in `tracing.js` if needed
- Use appropriate log levels (avoid excessive debug logging in production)
- Consider sampling for high-volume applications

## Environment Variables

Configure in `.env`:

```bash
# Required
OTEL_BEARER_TOKEN=your_token_here

# Optional
OTEL_SERVICE_NAME=porsche-ev-insights-server
OTEL_LOG_LEVEL=info  # debug, info, warn, error
```