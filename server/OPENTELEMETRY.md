# OpenTelemetry Configuration

This server is instrumented with OpenTelemetry for distributed tracing and observability.

## Overview

The OpenTelemetry SDK automatically instruments:
- HTTP requests (incoming and outgoing)
- Express routes and middleware
- Fetch API calls (node-fetch)
- And more via auto-instrumentation

## Configuration

### Required Environment Variables

```bash
OTEL_BEARER_TOKEN=your_actual_bearer_token
```

The bearer token is required for authentication with the OTLP endpoint.

### Optional Environment Variables

```bash
# Override the default service name
OTEL_SERVICE_NAME=porsche-ev-insights-server

# Set log level for OpenTelemetry diagnostics
OTEL_LOG_LEVEL=info  # Options: debug, info, warn, error
```

## Setup Instructions

1. **Create a `.env` file** in the `server/` directory:
   ```bash
   cp .env.example .env
   ```

2. **Set your bearer token** in the `.env` file:
   ```bash
   OTEL_BEARER_TOKEN=your_actual_bearer_token
   ```

3. **Start the server** (the SDK will initialize automatically):
   ```bash
   npm start
   ```

## OTLP Endpoint

Traces are exported to:
- **Endpoint:** `observability-auth-proxy-otlp.prod01.useast2.kubernetes.aws.cudaops.com:443`
- **Protocol:** gRPC over HTTPS
- **Authentication:** Bearer token in `authorization` header

## Viewing Traces

Once configured, traces will be automatically collected for:
- All incoming HTTP requests to your API endpoints
- Outgoing requests to Porsche Connect API
- OAuth authentication flows
- Database/file operations (configurable)

## Troubleshooting

### Enable Debug Logging

Set the log level to debug to see detailed OpenTelemetry information:

```bash
OTEL_LOG_LEVEL=debug npm start
```

### Common Issues

1. **"OTEL_BEARER_TOKEN not set" warning**
   - Set the `OTEL_BEARER_TOKEN` environment variable in your `.env` file

2. **Traces not appearing**
   - Verify bearer token is correct
   - Check network connectivity to the OTLP endpoint
   - Enable debug logging to see export attempts

3. **Too many traces**
   - Health check endpoints (`/api/health`) are already filtered out
   - Additional filtering can be configured in `tracing.js`

## Customization

Edit `server/tracing.js` to:
- Add custom resource attributes
- Enable/disable specific instrumentations
- Configure sampling rates
- Add custom span processors or exporters

### Example: Adding Custom Attributes

```javascript
const resource = defaultResource().merge(
  resourceFromAttributes({
    [ATTR_SERVICE_NAME]: 'porsche-ev-insights-server',
    [ATTR_SERVICE_VERSION]: '1.0.0',
    'deployment.environment': process.env.NODE_ENV || 'development',
    // Add your custom attributes here
    'team': 'platform',
    'region': 'us-east-2',
  })
);
```

### Example: Filtering Specific Routes

```javascript
'@opentelemetry/instrumentation-http': {
  enabled: true,
  ignoreIncomingRequestHook: (request) => {
    // Ignore health checks and any other noisy endpoints
    return request.url?.includes('/api/health') ||
           request.url?.includes('/favicon.ico');
  },
}
```

## Production Considerations

1. **Environment Variables**: Use secure secret management for `OTEL_BEARER_TOKEN`
2. **Sampling**: Consider implementing sampling for high-traffic production environments
3. **Performance**: Auto-instrumentation has minimal overhead (~5-10% typically)
4. **Log Level**: Set `OTEL_LOG_LEVEL=error` in production to reduce noise

## References

- [OpenTelemetry JS Documentation](https://opentelemetry.io/docs/languages/js/)
- [OTLP Exporter](https://opentelemetry.io/docs/specs/otlp/)
- [Auto-Instrumentation](https://opentelemetry.io/docs/languages/js/automatic/)