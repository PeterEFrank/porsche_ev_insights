# Porsche EV Insights - Architecture Documentation

## Table of Contents
1. [System Overview](#system-overview)
2. [Architecture Diagrams](#architecture-diagrams)
3. [Component Descriptions](#component-descriptions)
4. [Data Flow](#data-flow)
5. [Distributed Tracing](#distributed-tracing)
6. [Security & Authentication](#security--authentication)
7. [Key Technical Decisions](#key-technical-decisions)

---

## System Overview

Porsche EV Insights is a microservices-based web application that provides electric vehicle charging insights using data from Porsche Connect. The system uses Kafka for asynchronous messaging between services and OpenTelemetry for comprehensive distributed tracing.

### Technology Stack
- **Frontend**: React (Vite), TailwindCSS
- **Backend**: Node.js, Express
- **Message Queue**: Apache Kafka (via KafkaJS)
- **Observability**: OpenTelemetry (Grafana Cloud)
- **Authentication**: OAuth 2.0 + PKCE (Porsche Connect)
- **Infrastructure**: Docker Compose (local development)

### Core Services
1. **Frontend** (React SPA) - Port 5173
2. **Main Server** (API Gateway) - Port 3001
3. **Login Server** (Auth Service) - Background consumer
4. **Kafka Cluster** (Zookeeper + Broker) - Ports 9092, 2181
5. **Kafka UI** (Management interface) - Port 8080

---

## Architecture Diagrams

### High-Level System Architecture

```mermaid
graph TB
    subgraph "Client Layer"
        FE[React Frontend<br/>Port 5173]
    end

    subgraph "API Gateway Layer"
        MS[Main Server<br/>Express API<br/>Port 3001]
    end

    subgraph "Message Bus"
        K[Apache Kafka<br/>Port 9092]
        KUI[Kafka UI<br/>Port 8080]
        ZK[Zookeeper<br/>Port 2181]
    end

    subgraph "Service Layer"
        LS[Login Server<br/>Auth Service<br/>Consumer]
    end

    subgraph "External Services"
        PC[Porsche Connect API<br/>identity.porsche.com]
        GC[Grafana Cloud<br/>OpenTelemetry]
    end

    FE -->|HTTP/REST| MS
    MS -->|Produce| K
    K -->|Consume| LS
    LS -->|Produce| K
    K -->|Consume| MS
    LS -->|OAuth 2.0| PC
    MS -->|OTLP/gRPC| GC
    LS -->|OTLP/gRPC| GC
    K -.->|Manages| ZK
    KUI -.->|Monitor| K

    style FE fill:#e1f5ff
    style MS fill:#fff4e1
    style LS fill:#fff4e1
    style K fill:#ffe1e1
    style PC fill:#e1ffe1
    style GC fill:#f0e1ff
```

### Authentication Flow with Kafka

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant MS as Main Server<br/>(API Gateway)
    participant K as Kafka
    participant LS as Login Server<br/>(Auth Service)
    participant PC as Porsche Connect

    Note over FE,PC: Step 1: Initial Login Request
    FE->>MS: POST /api/auth/login<br/>{email, password}<br/>Header: X-Login-Flow-Id
    activate MS
    MS->>MS: Generate request_id<br/>Extract login_flow_id<br/>Create trace_id
    MS->>K: Publish auth.login.request<br/>{request_id, login_flow_id, credentials}<br/>Headers: traceparent, tracestate
    MS->>MS: Store pending request<br/>with 30s timeout

    K->>LS: Consume auth.login.request<br/>Extract trace context
    activate LS
    LS->>PC: OAuth 2.0 + PKCE Flow<br/>Step 1-4

    alt Captcha Required
        PC-->>LS: Captcha required<br/>captcha_image + state
        LS->>K: Publish auth.login.response<br/>{captcha_required: true}
        K->>MS: Consume auth.login.response
        MS-->>FE: 400 Bad Request<br/>{captchaRequired: true,<br/>captchaImage, captchaState,<br/>loginFlowId}
        deactivate LS
        deactivate MS

        Note over FE,PC: Step 2: Captcha Submission
        FE->>FE: User enters captcha code
        FE->>MS: POST /api/auth/login<br/>{email, password, captchaCode,<br/>captchaState, loginFlowId}<br/>Header: X-Login-Flow-Id (SAME)
        activate MS
        MS->>MS: Generate new request_id<br/>Reuse SAME login_flow_id<br/>Create new trace_id
        MS->>K: Publish auth.login.request<br/>{request_id, login_flow_id, captcha}

        K->>LS: Consume auth.login.request
        activate LS
        LS->>PC: OAuth 2.0 + PKCE Flow<br/>with captcha code
    end

    PC-->>LS: Authorization code
    LS->>PC: Exchange code for tokens
    PC-->>LS: Access + Refresh tokens

    LS->>K: Publish auth.login.response<br/>{success: true, tokens}
    deactivate LS

    K->>MS: Consume auth.login.response
    MS->>MS: Resolve pending promise<br/>Create session<br/>Persist to disk
    MS-->>FE: 200 OK<br/>{sessionId, expiresIn}
    deactivate MS

    FE->>FE: Store sessionId<br/>in localStorage
```

### Kafka Message Topics and Payloads

```mermaid
graph LR
    subgraph "auth.login.request"
        LR[Message Payload<br/>---<br/>event_type: auth.login.request<br/>request_id: UUID<br/>login_flow_id: UUID<br/>user_hash: SHA256<br/>email: string dev only<br/>password: string<br/>captcha_code: string optional<br/>captcha_state: string optional<br/>ip_address: string<br/>timestamp: ISO8601<br/>trace_id: string<br/><br/>Headers:<br/>traceparent: W3C format<br/>tracestate: W3C format]
    end

    subgraph "auth.login.response"
        LSP[Message Payload<br/>---<br/>event_type: auth.login.response<br/>request_id: UUID<br/>success: boolean<br/>session_id: UUID optional<br/>tokens: object optional<br/>├─ accessToken<br/>├─ refreshToken<br/>└─ expiresAt<br/>user_hash: SHA256<br/>email: string dev only<br/>error: string optional<br/>captcha_required: boolean optional<br/>captcha_image: base64 optional<br/>captcha_state: string optional<br/>timestamp: ISO8601<br/>trace_id: string<br/><br/>Headers:<br/>traceparent: W3C format<br/>tracestate: W3C format]
    end

    MS[Main Server<br/>Producer/Consumer] -->|Produce| LR
    LR -->|Consume| LS[Login Server<br/>Consumer/Producer]
    LS -->|Produce| LSP
    LSP -->|Consume| MS

    style LR fill:#ffe1e1
    style LSP fill:#e1ffe1
```

### Distributed Tracing Architecture

```mermaid
graph TB
    subgraph "Frontend Request"
        FR[HTTP Request<br/>User clicks login]
    end

    subgraph "Main Server Span"
        MS1[HTTP Handler<br/>trace_id: ABC123<br/>span_id: 001]
        MS2[Kafka Producer<br/>SpanKind.PRODUCER<br/>span_id: 002<br/>parent: 001]
        MS3[Kafka Consumer<br/>SpanKind.CONSUMER<br/>span_id: 006<br/>parent: 001]
        MS4[Session Created<br/>span_id: 007<br/>parent: 001]
    end

    subgraph "Kafka Message"
        KM[Message Headers<br/>traceparent:<br/>00-ABC123-002-01<br/>tracestate: ...]
    end

    subgraph "Login Server Span"
        LS1[Kafka Consumer<br/>SpanKind.CONSUMER<br/>trace_id: ABC123<br/>span_id: 003<br/>parent: 002 extracted]
        LS2[OAuth Flow<br/>span_id: 004<br/>parent: 003]
        LS3[Kafka Producer<br/>SpanKind.PRODUCER<br/>span_id: 005<br/>parent: 003]
    end

    subgraph "Grafana Cloud"
        GC[Trace Timeline<br/>trace_id: ABC123<br/>---<br/>001: HTTP Handler 1200ms<br/>  002: Kafka Send 50ms<br/>    003: Login Process 1000ms<br/>      004: OAuth Flow 900ms<br/>      005: Kafka Send 30ms<br/>  006: Kafka Receive 20ms<br/>  007: Session Create 100ms]
    end

    FR --> MS1
    MS1 --> MS2
    MS2 -->|Inject Context| KM
    KM -->|Extract Context| LS1
    LS1 --> LS2
    LS2 --> LS3
    LS3 -->|Inject Context| KM
    KM --> MS3
    MS3 --> MS4

    MS1 -.->|OTLP/gRPC| GC
    LS1 -.->|OTLP/gRPC| GC

    style MS1 fill:#fff4e1
    style MS2 fill:#fff4e1
    style MS3 fill:#fff4e1
    style MS4 fill:#fff4e1
    style LS1 fill:#ffe1f4
    style LS2 fill:#ffe1f4
    style LS3 fill:#ffe1f4
    style KM fill:#ffe1e1
    style GC fill:#f0e1ff
```

### Dual-Layer Correlation Strategy

```mermaid
graph TB
    subgraph "Technical Tracing - trace_id"
        T1[Request 1<br/>trace_id: ABC123<br/>login_flow_id: XYZ789]
        T2[Request 2<br/>trace_id: DEF456<br/>login_flow_id: XYZ789]
    end

    subgraph "Business Flow Correlation - login_flow_id"
        B1[Step 1: Initial Login<br/>login_flow_id: XYZ789<br/>Generated by Frontend]
        B2[Step 2: Captcha Submit<br/>login_flow_id: XYZ789<br/>Reused from Step 1]
    end

    subgraph "Why Both IDs?"
        E1[trace_id:<br/>Tracks single request<br/>through distributed system<br/>Changes on retry/new HTTP req<br/>OpenTelemetry standard]
        E2[login_flow_id:<br/>Links multi-step business flow<br/>Persists across retries<br/>User-facing correlation<br/>Application-level concept]
    end

    T1 --> B1
    T2 --> B2
    B1 -.->|Same flow| B2

    style T1 fill:#e1f5ff
    style T2 fill:#e1f5ff
    style B1 fill:#ffe1e1
    style B2 fill:#ffe1e1
    style E1 fill:#f0e1ff
    style E2 fill:#fff4e1
```

### OAuth 2.0 + PKCE Flow Detail

```mermaid
sequenceDiagram
    participant LS as Login Server
    participant PC as Porsche Connect<br/>identity.porsche.com

    Note over LS,PC: PKCE Setup
    LS->>LS: Generate code_verifier (random)
    LS->>LS: Generate code_challenge<br/>SHA256(code_verifier)

    Note over LS,PC: Step 1: Initiate OAuth
    LS->>PC: GET /oauth/authorize<br/>?client_id=qIkoJqlAXvbj4R3j12ct3zdinPId0Zbl<br/>&redirect_uri=https://security.porsche.com/auth/en-GB/app/callback<br/>&response_type=code<br/>&code_challenge={challenge}<br/>&code_challenge_method=S256<br/>&scope=openid profile email offline_access mbb<br/>&state={random}
    PC-->>LS: 302 Redirect to login page<br/>state parameter

    Note over LS,PC: Step 2: Submit Email
    LS->>PC: POST /usernamepassword/login<br/>{state, email, connection}
    PC-->>LS: 200 OK<br/>HTML with universal_login_context<br/>(base64 encoded JSON)
    LS->>LS: Extract universal_login_context<br/>Parse base64 JSON

    Note over LS,PC: Step 3: Submit Password
    LS->>PC: POST /usernamepassword/login<br/>{state, username, password, captcha?}

    alt Captcha Required
        PC-->>LS: 200 OK<br/>HTML with captcha image<br/>captcha session state
        LS-->>LS: Return captcha_required
    else Success
        PC-->>LS: 302 Redirect<br/>Location: /continue?state={state}
    end

    Note over LS,PC: Step 4: Handle Redirects
    LS->>PC: GET /continue?state={state}
    PC-->>LS: 302 Redirect (skip passkey)
    LS->>PC: Follow redirect
    PC-->>LS: 302 Redirect to callback<br/>?code={auth_code}&state={state}

    Note over LS,PC: Step 5: Exchange Code for Tokens
    LS->>PC: POST /oauth/token<br/>{grant_type=authorization_code,<br/>code={auth_code},<br/>code_verifier={verifier},<br/>redirect_uri,<br/>client_id}
    PC-->>LS: 200 OK<br/>{access_token, refresh_token,<br/>expires_in, token_type}

    LS->>LS: Calculate expiresAt<br/>= now + expires_in
```

---

## Component Descriptions

### Frontend (React SPA)
**Location**: `/src`
**Port**: 5173 (dev), 4173 (preview)

#### Key Components
- **PorscheConnectModal.jsx**: Handles login UI, captcha display, multi-step flow
- **porscheConnect.js**: Service layer for API communication
  - Generates `login_flow_id` using `crypto.randomUUID()`
  - Sends `X-Login-Flow-Id` header
  - Stores session in localStorage
  - Handles captcha state persistence

#### State Management
- `loginFlowId`: Stored in component state, passed through captcha step
- `captchaSession`: Backend-provided state for captcha verification
- Session persistence via localStorage

### Main Server (API Gateway)
**Location**: `/server`
**Port**: 3001

#### Responsibilities
1. Serve frontend HTTP requests
2. Session management (in-memory + encrypted disk persistence)
3. Kafka producer for login requests
4. Kafka consumer for login responses
5. Request-response correlation via pending promises
6. OpenTelemetry trace context propagation

#### Key Files
- **index.js**: Express app, HTTP endpoints, Kafka consumer
- **kafka-client.js**: Singleton Kafka connection manager
- **kafka-producer.js**: Trace-aware message publishing
- **metrics.js**: OpenTelemetry metrics definitions
- **tracing.js**: OpenTelemetry SDK initialization
- **pii-sanitizer.js**: Email hashing for logs

#### Session Storage
```javascript
tokenStore = Map {
  sessionId => {
    accessToken: string,
    refreshToken: string,
    expiresAt: timestamp,
    email: string,
    createdAt: timestamp
  }
}
```

Persisted to disk with AES-256-GCM encryption at `.sessions/tokens.enc`

### Login Server (Auth Service)
**Location**: `/login-server`
**Execution**: Background Kafka consumer

#### Responsibilities
1. Consume `auth.login.request` messages
2. Perform OAuth 2.0 + PKCE flow with Porsche Connect
3. Handle captcha challenges
4. Publish `auth.login.response` messages
5. OpenTelemetry trace context extraction/propagation

#### Key Files
- **index.js**: Kafka consumer main loop, message processing
- **oauth-flow.js**: Complete OAuth implementation
  - PKCE code challenge generation
  - Multi-step form submission
  - HTML parsing (base64-encoded context)
  - Redirect chain handling
- **kafka-producer.js**: Response publishing
- **metrics.js**: Auth-specific metrics

#### OAuth Configuration
```javascript
const CONFIG = {
  AUTHORIZATION_SERVER: 'identity.porsche.com',
  CLIENT_ID: 'qIkoJqlAXvbj4R3j12ct3zdinPId0Zbl',
  REDIRECT_URI: 'https://security.porsche.com/auth/en-GB/app/callback',
  SCOPES: ['openid', 'profile', 'email', 'offline_access', 'mbb', ...],
  USER_AGENT: 'de.porsche.one/18.26.09-row+162630 (android)'
};
```

### Kafka Infrastructure
**Location**: `/docker-compose.yml`

#### Components
- **Zookeeper**: Coordination service (port 2181)
- **Kafka Broker**: Message broker (port 9092)
- **Kafka UI**: Web interface (port 8080)

#### Topics
- `auth.login.request`: Main → Login
- `auth.login.response`: Login → Main

#### Consumer Groups
- `main-server-response-group`: Main server response consumer
- `login-server-group`: Login server request consumer

---

## Data Flow

### Login Flow (Success Path)

1. **User Interaction**
   - User enters email/password in frontend
   - Frontend generates `login_flow_id` UUID
   - Frontend sends POST to `/api/auth/login`

2. **Main Server Processing**
   - Extract `login_flow_id` from header/body
   - Generate `request_id` UUID
   - Create OpenTelemetry span with `trace_id`
   - Inject W3C trace context into Kafka message headers
   - Publish to `auth.login.request` topic
   - Store pending promise in `pendingLogins` Map
   - Set 30-second timeout

3. **Kafka Delivery**
   - Message persisted to topic partition
   - Headers: `traceparent`, `tracestate`
   - Payload: credentials, IDs, metadata

4. **Login Server Processing**
   - Consume message from `auth.login.request`
   - Extract trace context from headers
   - Create child span with `SpanKind.CONSUMER`
   - Parse message payload
   - Execute OAuth flow:
     - Generate PKCE challenge
     - Submit email, password
     - Handle redirects
     - Exchange code for tokens
   - Publish to `auth.login.response` topic

5. **Main Server Response**
   - Consume message from `auth.login.response`
   - Match `request_id` to pending promise
   - Clear timeout
   - Create session with tokens
   - Persist session to disk
   - Resolve promise
   - Return sessionId to frontend

6. **Frontend Session**
   - Store sessionId in localStorage
   - Include in subsequent API requests
   - Auto-refresh on token expiration

### Login Flow (Captcha Path)

1. **Initial Attempt** (Steps 1-4 same as success path)

2. **Captcha Detection**
   - Porsche returns HTML with captcha image
   - Login server extracts captcha state
   - Publishes response with `captcha_required: true`

3. **Main Server Returns Captcha**
   - Resolve pending promise with captcha data
   - Return 400 status with:
     - `captchaImage`: base64 PNG
     - `captchaState`: encrypted session
     - `loginFlowId`: SAME as original request

4. **Frontend Displays Captcha**
   - Store `loginFlowId` in component state
   - Render captcha image
   - Collect user input

5. **Captcha Submission**
   - User enters code
   - Frontend sends POST with:
     - Same email/password
     - `captchaCode`: user input
     - `captchaState`: from previous response
     - `loginFlowId`: REUSED from state
   - New `trace_id` created (new HTTP request)
   - SAME `login_flow_id` maintained

6. **Second Attempt** (continues with success flow)

---

## Distributed Tracing

### Trace Context Propagation

#### W3C Trace Context Format
```
traceparent: 00-{trace_id}-{span_id}-{flags}
Example: 00-0af7651916cd43dd8448eb211c80319c-00f067aa0ba902b7-01

tracestate: vendor1=value1,vendor2=value2
```

#### Propagation Flow

1. **Frontend → Main Server**
   - Frontend doesn't create trace (browser limitation)
   - Main server creates root span on HTTP request
   - `trace_id` generated by OpenTelemetry SDK

2. **Main Server → Kafka**
   - `propagation.inject(context.active(), carrier)`
   - Injects `traceparent` and `tracestate` into message headers
   - Creates producer span (`SpanKind.PRODUCER`)

3. **Kafka → Login Server**
   - Headers preserved in message delivery
   - `propagation.extract(context.active(), headers)`
   - Extracts parent context
   - Creates consumer span (`SpanKind.CONSUMER`) as child

4. **Login Server → Kafka**
   - Same trace context maintained
   - New producer span created
   - Context injected into response message

5. **Kafka → Main Server**
   - Context extracted from response headers
   - Original trace continues
   - Final spans recorded

### OpenTelemetry Configuration

#### Trace Exporter
- Protocol: OTLP/gRPC
- Endpoint: `https://otlp-gateway-prod-us-east-0.grafana.net/otlp`
- Authentication: Bearer token
- Batch processor: 5s delay, 512 max queue

#### Metrics Exporter
- Protocol: OTLP/gRPC
- Export interval: 60s
- Histograms: Explicit bucket boundaries
- Counters: Cumulative aggregation

#### Resource Attributes
- `service.name`: `porsche-ev-insights` or `porsche-ev-insights-login-server`
- `service.version`: from package.json
- `deployment.environment`: `development` / `production`
- `host.name`: OS hostname

### Key Metrics

#### Authentication Metrics
```javascript
auth_login_attempts_total{success, captcha, user_hash}
auth_login_success_total{user_hash}
auth_login_failure_total{error, user_hash}
auth_session_created_total{user_hash}
auth_active_sessions{} // gauge
```

#### Kafka Metrics
```javascript
kafka_messages_sent_total{topic, success}
kafka_message_send_duration_ms{topic} // histogram
kafka_producer_errors_total{topic, error_type}
```

#### HTTP Metrics (auto-instrumented)
```javascript
http_server_duration_ms{method, route, status_code}
http_server_request_size_bytes{method, route}
http_server_response_size_bytes{method, route}
```

### Logging Strategy

#### Log Format
```json
{
  "timestamp": "2024-01-15T10:30:45.123Z",
  "level": "info",
  "message": "Processing login request",
  "trace_id": "0af7651916cd43dd8448eb211c80319c",
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "login_flow_id": "73d06934-ff3c-46f3-9d40-94b3e7ea0008",
  "user_hash": "a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3",
  "component": "main-server"
}
```

#### PII Sanitization
- Emails hashed with SHA256
- Passwords never logged
- Tokens truncated to first 10 chars in dev mode
- IP addresses hashed in production

---

## Security & Authentication

### OAuth 2.0 + PKCE

#### Why PKCE?
- Protects against authorization code interception
- No client secret needed (public client)
- SHA256-based code challenge
- One-time use code verifier

#### Security Features
1. **Random state parameter**: CSRF protection
2. **Code challenge**: Prevents code injection
3. **Redirect URI validation**: Exact match required
4. **Token encryption**: AES-256-GCM for disk storage
5. **Session expiration**: Based on token lifetime
6. **Refresh token rotation**: New token on each refresh

### Session Management

#### Session Creation
```javascript
sessionId = generateSecureSessionId() // 32-byte random hex
tokenStore.set(sessionId, {
  accessToken: string,    // Porsche access token
  refreshToken: string,   // Porsche refresh token
  expiresAt: timestamp,   // Calculated expiry
  email: string,          // User email
  createdAt: timestamp    // Session creation
})
```

#### Persistence
- **Format**: Encrypted JSON
- **Algorithm**: AES-256-GCM
- **Key derivation**: SHA256(SESSION_ENCRYPTION_KEY)
- **IV**: Random 16 bytes per encryption
- **Location**: `.sessions/tokens.enc`
- **Trigger**: On session create, update, delete

#### Token Refresh Flow
1. Client sends expired sessionId
2. Server checks `expiresAt < now`
3. Use `refreshToken` to get new tokens from Porsche
4. Update session with new tokens
5. Return new expiry to client

### Rate Limiting

```javascript
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,                    // 5 requests per window
  message: 'Too many login attempts'
});
```

### Captcha Handling

#### Server-Side State (Development)
- Login server stores captcha state in-memory
- State expires after 5 minutes
- Keyed by session UUID

#### Stateless Session (Production/Vercel)
- Captcha state encoded in session token
- Self-contained, no server storage
- Validated on submission

---

## Key Technical Decisions

### 1. Microservices vs Monolith
**Decision**: Split into Main Server + Login Server

**Rationale**:
- **Separation of concerns**: Gateway vs auth logic
- **Independent scaling**: Auth bottleneck isolated
- **Service resilience**: Login failure doesn't crash API gateway
- **Future expansion**: Easy to add more services (data sync, analytics)

**Trade-offs**:
- Increased complexity (Kafka, distributed tracing)
- Network latency (~50ms per message)
- Operational overhead (multiple processes)

### 2. Kafka for Service Communication
**Decision**: Use Kafka instead of direct HTTP or gRPC

**Rationale**:
- **Durability**: Messages persisted, survive restarts
- **Decoupling**: Services don't need to know about each other
- **Scalability**: Multiple consumers can process in parallel
- **Audit trail**: All auth events logged in topics
- **Future flexibility**: Add event consumers (webhooks, analytics)

**Trade-offs**:
- Infrastructure requirement (Zookeeper + Kafka)
- Learning curve for developers
- Complexity in request-response pattern
- 30-second timeout for responses

### 3. Dual-Layer Correlation
**Decision**: Both `trace_id` (OpenTelemetry) and `login_flow_id` (business)

**Rationale**:
- **Technical tracing**: `trace_id` tracks single request through system
  - Changes on retry or new HTTP request
  - Standard OpenTelemetry ID
  - Used for performance analysis
- **Business correlation**: `login_flow_id` links multi-step flows
  - Persists across retries and captcha steps
  - User-facing correlation
  - Used for debugging auth issues

**Example**:
```
Step 1 (initial):
  trace_id: ABC123 (new HTTP request)
  login_flow_id: XYZ789 (generated by frontend)

Step 2 (captcha):
  trace_id: DEF456 (new HTTP request, different trace)
  login_flow_id: XYZ789 (SAME, reused from step 1)
```

**Query patterns**:
- "What happened in this specific request?" → Filter by `trace_id`
- "Show me all attempts for this login flow?" → Filter by `login_flow_id`

### 4. W3C Trace Context for Propagation
**Decision**: Use W3C `traceparent`/`tracestate` headers

**Rationale**:
- **Industry standard**: Supported by all major tracing tools
- **Vendor neutral**: Works with Grafana, Datadog, Honeycomb, etc.
- **Built-in support**: OpenTelemetry SDK handles injection/extraction
- **Future-proof**: Standard continues to evolve

**Alternative considered**: Custom headers (rejected for non-standard)

### 5. In-Memory Session Storage
**Decision**: In-memory Map with disk persistence

**Rationale**:
- **Fast access**: O(1) lookup for session validation
- **Encrypted backup**: Survives restarts without database
- **Simple implementation**: No database setup required
- **Suitable scale**: Single-instance deployment

**Trade-offs**:
- Not suitable for multi-instance deployments
- Limited to single server memory
- Future migration to Redis recommended for production

### 6. KafkaJS Library
**Decision**: Use KafkaJS over node-rdkafka

**Rationale**:
- **Pure JavaScript**: No native dependencies, easier deployment
- **Active maintenance**: Well-supported, frequent updates
- **Good documentation**: Clear examples and API
- **Production-ready**: Used by many companies

**Trade-offs**:
- Slightly lower performance than native librdkafka
- Less control over low-level Kafka features

### 7. Grafana Cloud for Observability
**Decision**: Use managed OpenTelemetry backend

**Rationale**:
- **No infrastructure**: No Prometheus/Grafana/Loki to manage
- **Generous free tier**: Suitable for development/small deployments
- **Unified platform**: Traces, metrics, logs in one place
- **Standard protocol**: OTLP/gRPC, vendor-agnostic

**Cost**: Free tier sufficient for current scale

---

## Deployment Architecture

### Local Development

```
Terminal 1: npm run kafka:start     # Docker Compose (Kafka + Zookeeper + UI)
Terminal 2: cd server && npm run dev       # Main Server (port 3001)
Terminal 3: cd login-server && npm run dev # Login Server (consumer)
Terminal 4: npm run dev             # Frontend (port 5173)
```

### Production Considerations

#### Vercel Serverless
- Frontend and Main Server deployed to Vercel
- **Issue**: Kafka consumer can't run in serverless (no long-running processes)
- **Solution**: Login Server needs separate hosting (e.g., Railway, Fly.io, ECS)

#### Recommended Stack
```
Frontend: Vercel (static hosting)
Main Server: Vercel Serverless Functions
Login Server: Railway (container, persistent process)
Kafka: Confluent Cloud or AWS MSK (managed)
Sessions: Redis Cloud (replace in-memory)
```

#### Environment Variables
```bash
# Main Server
KAFKA_BROKERS=kafka-prod.example.com:9092
OTEL_BEARER_TOKEN=secret
SESSION_ENCRYPTION_KEY=32-byte-hex
NODE_ENV=production
PORT=3001

# Login Server
KAFKA_BROKERS=kafka-prod.example.com:9092
OTEL_BEARER_TOKEN=secret
OTEL_SERVICE_NAME=porsche-ev-insights-login-server
NODE_ENV=production
```

---

## Monitoring & Debugging

### Key Dashboards

#### Authentication Dashboard
```promql
# Login attempts
sum(rate(auth_login_attempts_total[5m])) by (success)

# Login latency
histogram_quantile(0.99, sum(rate(kafka_message_send_duration_bucket[5m])) by (le, topic))

# Active sessions
auth_active_sessions{}
```

#### Kafka Health
```promql
# Message throughput
sum(rate(kafka_messages_sent_total[5m])) by (topic)

# Error rate
sum(rate(kafka_producer_errors_total[5m])) by (topic, error_type)
```

#### Distributed Traces
- Query by `trace_id` for single request
- Query by `login_flow_id` for multi-step flows
- Look for spans with errors or high latency
- Check parent-child relationships

### Common Issues

#### "Invalid email address" error
- **Cause**: Multiple server instances consuming same message
- **Solution**: Kill duplicate processes, ensure single consumer per group
- **Debug**: Check `ps aux | grep node`

#### Trace context not propagating
- **Cause**: Kafka headers not extracted correctly
- **Solution**: Ensure `propagation.extract()` called before span creation
- **Debug**: Log `message.headers` to verify `traceparent` present

#### Session lost after server restart
- **Cause**: In-memory Map cleared, persistence failed
- **Solution**: Check `.sessions/tokens.enc` exists and is readable
- **Debug**: Add logging in `loadTokenStore()` and `persistTokenStore()`

#### Kafka consumer lag
- **Cause**: Login server processing slower than message arrival
- **Solution**: Increase consumer instances or optimize OAuth flow
- **Debug**: Check Kafka UI for consumer group lag

---

## Future Enhancements

### Short-term
- [ ] Add Redis for session storage (multi-instance support)
- [ ] Implement token refresh endpoint
- [ ] Add health check endpoints (`/health`, `/ready`)
- [ ] Structured logging with JSON format
- [ ] Docker Compose for full production stack

### Medium-term
- [ ] Add more services (vehicle data sync, charge session analytics)
- [ ] Implement event sourcing for audit trail
- [ ] Add webhook support for auth events
- [ ] GraphQL API for frontend
- [ ] Add integration tests with Testcontainers

### Long-term
- [ ] Multi-tenant support
- [ ] Service mesh (Istio/Linkerd) for advanced traffic management
- [ ] CDC (Change Data Capture) from Kafka to data warehouse
- [ ] Machine learning for anomaly detection in auth patterns
- [ ] Real-time push notifications via WebSockets

---

## References

- [OpenTelemetry Specification](https://opentelemetry.io/docs/specs/otel/)
- [W3C Trace Context](https://www.w3.org/TR/trace-context/)
- [KafkaJS Documentation](https://kafka.js.org/)
- [OAuth 2.0 PKCE (RFC 7636)](https://datatracker.ietf.org/doc/html/rfc7636)
- [Grafana Cloud Documentation](https://grafana.com/docs/)

---

**Document Version**: 1.0
**Last Updated**: 2024-01-15
**Maintained By**: Engineering Team
