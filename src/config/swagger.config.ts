import path from "path";
import { fileURLToPath } from "url";
import swaggerJsdoc from "swagger-jsdoc";
import { serverConfig } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Gravil Cafe API",
      version: "1.0.0",
      description:
        "APIs for Student, Cafe Owner and a single Admin (authentication, cafe management and menu management).",
    },
    servers: [
      {
        url: "http://localhost:8000/api/v1",
        description: "Local Development Server",
      },
      {
        url: "https://gravly-backend-api.onrender.com/api/v1",
        description: "Production Server",
      },
    ],
    tags: [
      {
        name: "Authentication",
        description:
          "Student, Cafe Owner and Admin login / signup, token refresh and logout",
      },
      {
        name: "Cafes - Public",
        description: "Approved cafes visible to students (no login needed)",
      },
      {
        name: "Cafes - Owner",
        description: "Cafe application and cafe management for cafe owners",
      },
      {
        name: "Cafes - Admin",
        description: "Admin review of cafe applications (approve / reject)",
      },
      {
        name: "Menu - Owner",
        description:
          "Menu items and stock management for cafe owners (cafe must be approved)",
      },
      {
        name: "Menu - Public",
        description: "Cafe menu visible to students (no login needed)",
      },
      {
        name: "Cart",
        description: "Student shopping cart management",
      },
      {
        name: "Orders",
        description: "Student order placement, tracking, and cancellation",
      },
      {
        name: "Cafe Orders",
        description: "Cafe owner incoming order workflow, summary, and history",
      },
      {
        name: "Notifications",
        description: "Authenticated device registration and notification history",
      },
      {
        name: "System",
        description: "Application health and service availability",
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        /* ---------------- COMMON ---------------- */
        Error: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            message: { type: "string", example: "Something went wrong" },
            requestId: {
              type: "string",
              example: "5b3a4f6b-da81-4e45-bfff-be27cf0fd7c9",
            },
          },
        },
        Pagination: {
          type: "object",
          properties: {
            total: { type: "integer", example: 42 },
            page: { type: "integer", example: 1 },
            limit: { type: "integer", example: 10 },
            pages: { type: "integer", example: 5 },
          },
        },
        PagePagination: {
          type: "object",
          properties: {
            total: { type: "integer", example: 42 },
            page: { type: "integer", example: 1 },
            limit: { type: "integer", example: 10 },
            totalPages: { type: "integer", example: 5 },
          },
        },
        FileObject: {
          type: "object",
          properties: {
            url: {
              type: "string",
              example:
                "https://res.cloudinary.com/demo/image/upload/sample.jpg",
            },
            publicId: { type: "string", example: "cafes/665f/public/abc123" },
          },
        },
        Rating: {
          type: "object",
          properties: {
            average: { type: "number", example: 4.3 },
            count: { type: "integer", example: 128 },
          },
        },
        ApprovalStatus: {
          type: "string",
          enum: ["pending", "approved", "rejected"],
        },

        /* ---------------- USER ---------------- */
        User: {
          type: "object",
          properties: {
            id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
            name: { type: "string", example: "Riya Patel" },
            email: { type: "string", format: "email" },
            role: { type: "string", enum: ["student", "cafeOwner", "admin"] },
            profileImage: { type: "string", nullable: true },
            authProvider: {
              type: "string",
              enum: ["google", "apple", "password"],
            },
          },
        },
        AuthResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string", example: "Login successful" },
            data: {
              type: "object",
              properties: {
                accessToken: { type: "string" },
                refreshToken: { type: "string" },
                tokenType: { type: "string", example: "Bearer" },
                user: { $ref: "#/components/schemas/User" },
              },
            },
          },
        },
        CafeOwnerAuthResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            message: {
              type: "string",
              example: "Cafe Owner Google authentication successful",
            },
            data: {
              type: "object",
              properties: {
                accessToken: { type: "string" },
                refreshToken: { type: "string" },
                tokenType: { type: "string", example: "Bearer" },
                isApproved: { type: "boolean", example: false },
                approvalStatus: {
                  type: "string",
                  enum: ["not_registered", "pending", "approved", "rejected"],
                  example: "not_registered",
                },
                user: { $ref: "#/components/schemas/User" },
              },
            },
          },
        },
        SessionView: {
          type: "object",
          properties: {
            sessionId: { type: "string", format: "uuid" },
            deviceName: { type: "string", example: "Chrome on Linux" },
            deviceType: { type: "string", example: "desktop" },
            browser: { type: "string", example: "Chrome" },
            os: { type: "string", example: "Linux" },
            ipMasked: { type: "string", example: "192.168.1.*" },
            status: {
              type: "string",
              enum: ["ACTIVE", "REVOKED", "EXPIRED"],
            },
            loginAt: { type: "string", format: "date-time" },
            lastActivityAt: { type: "string", format: "date-time" },
            lastRefreshAt: {
              type: "string",
              format: "date-time",
              nullable: true,
            },
            expiresAt: { type: "string", format: "date-time" },
            isCurrent: { type: "boolean" },
          },
        },
        NotificationData: {
          type: "object",
          description: "String-valued navigation metadata; may be empty.",
          additionalProperties: { type: "string" },
          example: { screen: "order", orderId: "665f1c2e9b1d8a0012a4b5c6" },
        },
        NotificationRecord: {
          type: "object",
          required: ["_id", "recipientId", "type", "title", "body", "data", "isRead", "createdAt"],
          properties: {
            _id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
            recipientId: { type: "string", description: "Authenticated user's MongoDB ID." },
            type: { type: "string", maxLength: 80, example: "system" },
            title: { type: "string", maxLength: 120, example: "Demo Notification" },
            body: { type: "string", maxLength: 300, example: "Your notification system is working successfully!" },
            data: { $ref: "#/components/schemas/NotificationData" },
            eventKey: { type: "string", maxLength: 200, description: "Optional idempotency key persisted for notification deduplication." },
            isRead: { type: "boolean", example: false },
            createdAt: { type: "string", format: "date-time" },
            __v: { type: "integer", description: "Mongoose version key, when present." },
          },
          example: {
            _id: "665f1c2e9b1d8a0012a4b5c6",
            recipientId: "665f1c2e9b1d8a0012a4b5c7",
            type: "system",
            title: "Demo Notification",
            body: "Your notification system is working successfully!",
            data: { source: "demo-test" },
            isRead: false,
            createdAt: "2026-01-01T12:00:00.000Z",
            __v: 0,
          },
        },
        NotificationSocketPayload: {
          type: "object",
          required: ["id", "type", "title", "body", "data", "isRead", "createdAt"],
          properties: {
            id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
            type: { type: "string" },
            title: { type: "string" },
            body: { type: "string" },
            data: { $ref: "#/components/schemas/NotificationData" },
            isRead: { type: "boolean" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        NotificationHistoryPage: {
          type: "object",
          required: ["items", "page", "limit", "total", "pages", "nextCursor"],
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/NotificationRecord" } },
            page: { type: "integer", example: 1 },
            limit: { type: "integer", maximum: 50, example: 20 },
            total: { type: "integer", example: 3 },
            pages: { type: "integer", example: 1 },
            nextCursor: { type: "string", nullable: true, example: null },
          },
        },
        NotificationHistoryResponse: {
          type: "object",
          required: ["success", "data"],
          properties: {
            success: { type: "boolean", example: true },
            data: { $ref: "#/components/schemas/NotificationHistoryPage" },
          },
        },
        NotificationUnreadCountResponse: {
          type: "object",
          required: ["success", "data"],
          properties: {
            success: { type: "boolean", example: true },
            data: {
              type: "object",
              required: ["count"],
              properties: { count: { type: "integer", minimum: 0, example: 2 } },
            },
          },
        },
        DeviceTokenRegistrationRequest: {
          type: "object",
          additionalProperties: false,
          required: ["token"],
          properties: {
            token: { type: "string", minLength: 20, maxLength: 4096, pattern: "^\\S+$", description: "Native FCM registration token; ExpoPushToken/ExponentPushToken values are rejected.", example: "fcm-registration-token-example-1234567890" },
            installationId: { type: "string", minLength: 8, maxLength: 128, pattern: "^[A-Za-z0-9_-]+$", description: "Optional stable device installation identifier." },
            platform: { type: "string", enum: ["android", "ios", "web"] },
            deviceName: { type: "string", maxLength: 100 },
          },
          example: { token: "fcm-registration-token-example-1234567890", installationId: "install_12345678", platform: "android", deviceName: "Pixel 8" },
        },
        DeviceTokenUnregistrationRequest: {
          type: "object",
          additionalProperties: false,
          anyOf: [{ required: ["token"] }, { required: ["installationId"] }],
          properties: {
            token: { type: "string", minLength: 20, maxLength: 4096, pattern: "^\\S+$" },
            installationId: { type: "string", minLength: 8, maxLength: 128, pattern: "^[A-Za-z0-9_-]+$" },
          },
          example: { installationId: "install_12345678" },
        },
        DeviceTokenView: {
          type: "object",
          required: ["id", "installationId", "platform", "deviceName", "tokenMasked", "createdAt", "updatedAt"],
          properties: {
            id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6", description: "DeviceToken MongoDB ID, or a `legacy-N` identifier for a legacy user token." },
            installationId: { type: "string", nullable: true },
            platform: { type: "string", enum: ["android", "ios", "web"], nullable: true },
            deviceName: { type: "string", nullable: true },
            tokenMasked: { type: "string", description: "Only the final four token characters are returned, prefixed by an ellipsis.", example: "…7890" },
            createdAt: { type: "string", format: "date-time", nullable: true },
            updatedAt: { type: "string", format: "date-time", nullable: true },
          },
        },
        DeviceTokenListResponse: {
          type: "object",
          required: ["success", "data"],
          properties: {
            success: { type: "boolean", example: true },
            data: { type: "array", items: { $ref: "#/components/schemas/DeviceTokenView" } },
          },
        },
        NotificationMessageResponse: {
          type: "object",
          required: ["success", "message"],
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string", example: "Device registered" },
          },
        },
        NotificationMarkReadResponse: {
          type: "object",
          required: ["success", "data"],
          properties: {
            success: { type: "boolean", example: true },
            data: { $ref: "#/components/schemas/NotificationRecord" },
          },
        },
        NotificationMarkAllReadResponse: {
          type: "object",
          required: ["success", "data"],
          properties: {
            success: { type: "boolean", example: true },
            data: {
              type: "object",
              required: ["acknowledged", "modifiedCount"],
              properties: {
                acknowledged: { type: "boolean", example: true },
                modifiedCount: { type: "integer", example: 2 },
              },
            },
          },
        },
        DemoNotificationResponse: {
          type: "object",
          required: ["success", "message", "data"],
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string", example: "Demo notification created and queued for delivery" },
            data: {
              type: "object",
              required: ["notificationId", "created", "delivery"],
              properties: {
                notificationId: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
                created: { type: "boolean", example: true },
                delivery: {
                  type: "object",
                  required: ["socket", "push", "pushMessage"],
                  properties: {
                    socket: { type: "string", enum: ["queued", "unavailable"] },
                    push: { type: "string", enum: ["queued", "unavailable"] },
                    pushMessage: { type: "string" },
                  },
                },
              },
            },
          },
          example: {
            success: true,
            message: "Demo notification created and queued for delivery",
            data: {
              notificationId: "665f1c2e9b1d8a0012a4b5c6",
              created: true,
              delivery: { socket: "queued", push: "unavailable", pushMessage: "No registered FCM device token is available for this account" },
            },
          },
        },
        RedisHealthReport: {
          type: "object",
          required: ["healthy", "circuitState", "tcp", "rest", "metrics"],
          properties: {
            healthy: { type: "boolean" },
            circuitState: { type: "string", enum: ["CLOSED", "OPEN", "HALF_OPEN"] },
            tcp: {
              type: "object",
              properties: {
                configured: { type: "boolean" },
                connected: { type: "boolean" },
                status: { type: "string" },
                subscriberStatus: { type: "string" },
                latencyMs: { type: "number", nullable: true },
              },
            },
            rest: {
              type: "object",
              properties: {
                configured: { type: "boolean" },
                healthy: { type: "boolean" },
                latencyMs: { type: "number", nullable: true },
              },
            },
            metrics: {
              type: "object",
              properties: {
                tcpCommands: { type: "integer" },
                restCommands: { type: "integer" },
                cacheHits: { type: "integer" },
                cacheMisses: { type: "integer" },
                errors: { type: "integer" },
                circuitTrips: { type: "integer" },
                circuitState: { type: "string", enum: ["CLOSED", "OPEN", "HALF_OPEN"] },
                lastTcpLatencyMs: { type: "number", nullable: true },
                lastRestLatencyMs: { type: "number", nullable: true },
              },
            },
          },
        },
        SocketHealthReport: {
          type: "object",
          required: ["initialized", "workerId", "serverCount", "connectedSockets", "redisAdapterAttached", "adapterPubReady", "adapterSubReady", "transports"],
          properties: {
            initialized: { type: "boolean" },
            workerId: { type: "string" },
            serverCount: { type: "integer" },
            connectedSockets: { type: "integer" },
            redisAdapterAttached: { type: "boolean" },
            adapterPubReady: { type: "boolean" },
            adapterSubReady: { type: "boolean" },
            transports: { type: "array", items: { type: "string", enum: ["websocket", "polling"] } },
          },
        },
        HealthResponse: {
          type: "object",
          required: ["success", "status", "message", "data"],
          properties: {
            success: { type: "boolean" },
            status: { type: "string", enum: ["healthy", "unhealthy"] },
            message: { type: "string" },
            data: {
              type: "object",
              required: ["live", "ready", "uptime", "timestamp", "dependencies"],
              properties: {
                live: { type: "boolean", example: true },
                ready: { type: "boolean", example: true },
                draining: { type: "boolean", example: false },
                uptime: { type: "integer", minimum: 0, example: 3600 },
                timestamp: { type: "string", format: "date-time" },
                dependencies: {
                  type: "object",
                  required: ["mongodb", "socketIO"],
                  properties: {
                    mongodb: {
                      type: "object",
                      required: ["status"],
                      properties: { status: { type: "string", enum: ["healthy", "unhealthy"] } },
                    },
                    redis: {
                      type: "object",
                      required: ["status", "critical"],
                      properties: {
                        status: { type: "string", enum: ["healthy", "unhealthy"] },
                        critical: { type: "boolean" },
                        configured: { type: "boolean" },
                        timedOut: { type: "boolean" },
                        checkFailed: { type: "boolean" },
                        diagnostics: { $ref: "#/components/schemas/RedisHealthReport" },
                      },
                    },
                    socketIO: {
                      allOf: [
                        { $ref: "#/components/schemas/SocketHealthReport" },
                        { type: "object", required: ["status"], properties: { status: { type: "string", enum: ["healthy", "unavailable"] } } },
                      ],
                    },
                  },
                },
              },
            },
          },
          example: {
            success: true,
            status: "healthy",
            message: "Application is healthy",
            data: {
              live: true,
              ready: true,
              draining: false,
              uptime: 3600,
              timestamp: "2026-12-06T15:00:00.000Z",
              dependencies: {
                mongodb: { status: "healthy" },
                redis: {
                  status: "healthy",
                  critical: true,
                  diagnostics: {
                healthy: true,
                circuitState: "CLOSED",
                tcp: { configured: true, connected: true, status: "ready", subscriberStatus: "ready", latencyMs: 2 },
                rest: { configured: false, healthy: false, latencyMs: null },
                metrics: { tcpCommands: 3, restCommands: 0, cacheHits: 1, cacheMisses: 0, errors: 0, circuitTrips: 0, circuitState: "CLOSED", lastTcpLatencyMs: 2, lastRestLatencyMs: null },
              },
                },
                socketIO: { status: "healthy", initialized: true, workerId: "worker-1", serverCount: 1, connectedSockets: 2, redisAdapterAttached: true, adapterPubReady: true, adapterSubReady: true, transports: ["websocket", "polling"] },
              },
            },
          },
        },

        /* ---------------- CAFE: PUBLIC ---------------- */
        CafePublicSummary: {
          type: "object",
          properties: {
            _id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
            name: { type: "string", example: "Brew & Bites" },
            description: { type: "string" },
            logo: { type: "string" },
            coverImage: { $ref: "#/components/schemas/FileObject" },
            city: { type: "string", example: "Ahmedabad" },
            address: { type: "string" },
            landmark: { type: "string" },
            rating: { $ref: "#/components/schemas/Rating" },
            isOpen: { type: "boolean" },
            deliveryEnabled: { type: "boolean" },
            pickupEnabled: { type: "boolean" },
            deliveryFee: { type: "number", example: 20 },
            platformFee: { type: "number", example: 5 },
          },
        },
        CafePublicDetail: {
          allOf: [
            { $ref: "#/components/schemas/CafePublicSummary" },
            {
              type: "object",
              properties: {
                galleryImages: {
                  type: "array",
                  items: { $ref: "#/components/schemas/FileObject" },
                },
                state: { type: "string", example: "Gujarat" },
                pincode: { type: "string", example: "380001" },
              },
            },
          ],
        },

        /* ---------------- CAFE: OWNER ---------------- */
        CafeApplicationInput: {
          type: "object",
          required: [
            "name",
            "contactNumber",
            "email",
            "aadhaarNumber",
            "address",
            "city",
            "state",
            "pincode",
            "panNumber",
            "fssaiNumber",
            "accountHolderName",
            "accountNumber",
            "ifscCode",
            "panCardFront",
            "identityFront",
            "foodLicense",
            "cancelledCheque",
          ],
          properties: {
            name: { type: "string", example: "Brew & Bites" },
            description: { type: "string" },
            contactNumber: { type: "string", example: "9876543210" },
            email: { type: "string", format: "email" },
            ownerName: { type: "string" },
            ownerMobile: { type: "string", example: "9876543210" },
            aadhaarNumber: { type: "string", example: "123412341234" },
            address: { type: "string" },
            landmark: { type: "string" },
            city: { type: "string", example: "Ahmedabad" },
            state: { type: "string", example: "Gujarat" },
            pincode: { type: "string", example: "380001" },
            gstNumber: { type: "string", example: "24ABCDE1234F1Z5" },
            panNumber: { type: "string", example: "ABCDE1234F" },
            fssaiNumber: { type: "string", example: "12345678901234" },
            accountHolderName: { type: "string" },
            accountNumber: { type: "string", example: "123456789012" },
            ifscCode: { type: "string", example: "HDFC0001234" },
            deliveryEnabled: { type: "boolean", default: true },
            pickupEnabled: { type: "boolean", default: true },
            deliveryFee: { type: "number", default: 0 },

            logo: { type: "string", format: "binary" },
            coverImage: { type: "string", format: "binary" },
            galleryImages: {
              type: "array",
              maxItems: 10,
              items: { type: "string", format: "binary" },
            },
            panCardFront: { type: "string", format: "binary" },
            panCardBack: { type: "string", format: "binary" },
            identityFront: { type: "string", format: "binary" },
            identityBack: { type: "string", format: "binary" },
            foodLicense: { type: "string", format: "binary" },
            cancelledCheque: { type: "string", format: "binary" },
          },
        },
        CafeOwnerView: {
          type: "object",
          properties: {
            _id: { type: "string" },
            code: { type: "string", example: "CAFE-A1B2C3D4" },
            name: { type: "string" },
            description: { type: "string" },
            logo: { type: "string" },
            coverImage: { $ref: "#/components/schemas/FileObject" },
            galleryImages: {
              type: "array",
              items: { $ref: "#/components/schemas/FileObject" },
            },
            contactNumber: { type: "string" },
            email: { type: "string", format: "email" },
            address: { type: "string" },
            city: { type: "string" },
            state: { type: "string" },
            pincode: { type: "string" },
            approvalStatus: { $ref: "#/components/schemas/ApprovalStatus" },
            isApproved: { type: "boolean" },
            isOpen: { type: "boolean" },
            isVisible: { type: "boolean" },
            isActive: { type: "boolean" },
            deliveryEnabled: { type: "boolean" },
            pickupEnabled: { type: "boolean" },
            deliveryFee: { type: "number" },
            platformFee: { type: "number" },
            rating: { $ref: "#/components/schemas/Rating" },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        MyCafe: {
          type: "object",
          properties: {
            status: {
              type: "string",
              enum: ["not_registered", "pending", "approved", "rejected"],
              example: "approved",
            },
            rejectionReason: { type: "string", nullable: true },
            cafe: {
              nullable: true,
              allOf: [{ $ref: "#/components/schemas/CafeOwnerView" }],
            },
          },
        },
        CafeOpenStatus: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            isOpen: { type: "boolean" },
          },
        },

        /* ---------------- CAFE: ADMIN ---------------- */
        CafeAdminSummary: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            city: { type: "string" },
            email: { type: "string", format: "email" },
            contactNumber: { type: "string" },
            approvalStatus: { $ref: "#/components/schemas/ApprovalStatus" },
            createdAt: { type: "string", format: "date-time" },
            owner: {
              type: "object",
              properties: {
                _id: { type: "string" },
                name: { type: "string" },
                email: { type: "string", format: "email" },
              },
            },
          },
        },
        CafeAdminDetail: {
          allOf: [
            { $ref: "#/components/schemas/CafeOwnerView" },
            {
              type: "object",
              properties: {
                aadhaarNumber: { type: "string", example: "123412341234" },
                panNumber: { type: "string", example: "ABCDE1234F" },
                gstNumber: { type: "string" },
                fssaiNumber: { type: "string" },
                accountHolderName: { type: "string" },
                accountNumber: { type: "string" },
                ifscCode: { type: "string" },
                rejectionReason: { type: "string" },
                documents: {
                  type: "object",
                  description: "Private documents returned as signed URLs",
                  properties: {
                    panCard: {
                      type: "object",
                      properties: {
                        front: { $ref: "#/components/schemas/FileObject" },
                        back: { $ref: "#/components/schemas/FileObject" },
                      },
                    },
                    identityProof: {
                      type: "object",
                      properties: {
                        front: { $ref: "#/components/schemas/FileObject" },
                        back: { $ref: "#/components/schemas/FileObject" },
                      },
                    },
                    foodLicense: { $ref: "#/components/schemas/FileObject" },
                    cancelledCheque: {
                      $ref: "#/components/schemas/FileObject",
                    },
                  },
                },
              },
            },
          ],
        },
        CafeApproveResult: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            approvalStatus: { type: "string", example: "approved" },
            code: { type: "string", example: "CAFE-A1B2C3D4" },
          },
        },
        CafeRejectResult: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string" },
            approvalStatus: { type: "string", example: "rejected" },
            rejectionReason: { type: "string" },
          },
        },

        /* ---------------- MENU ---------------- */
        MenuItemInput: {
          type: "object",
          required: ["name", "price"],
          properties: {
            name: { type: "string", example: "Cold Coffee", maxLength: 150 },
            description: {
              type: "string",
              example: "Chilled coffee with ice cream",
            },
            price: { type: "number", minimum: 0, example: 120 },
            category: {
              type: "string",
              default: "General",
              example: "Beverages",
            },
            isVeg: { type: "boolean", default: true },
            isAvailable: { type: "boolean", default: true },
            trackStock: {
              type: "boolean",
              default: false,
              description: "true = count stock, false = unlimited",
            },
            stock: { type: "integer", minimum: 0, example: 25 },
            image: { type: "string", format: "binary" },
          },
        },
        MenuItemUpdateInput: {
          type: "object",
          description:
            "All fields optional. Send only what you want to change.",
          properties: {
            name: { type: "string", example: "Cold Coffee Special" },
            description: { type: "string" },
            price: { type: "number", minimum: 0, example: 140 },
            category: { type: "string", example: "Beverages" },
            isVeg: { type: "boolean" },
            trackStock: { type: "boolean" },
            image: { type: "string", format: "binary" },
          },
        },
        MenuStockInput: {
          type: "object",
          description: "Send either `stock` or `adjust`, not both.",
          properties: {
            stock: {
              type: "integer",
              minimum: 0,
              example: 25,
              description: "Set exact quantity",
            },
            adjust: {
              type: "integer",
              example: -3,
              description:
                "Add (positive) or remove (negative) quantity. Non-zero.",
            },
            trackStock: {
              type: "boolean",
              description:
                "Optionally turn stock tracking on/off in the same call",
            },
          },
        },
        MenuItemOwnerView: {
          type: "object",
          properties: {
            _id: { type: "string", example: "665f1c2e9b1d8a0012a4b5c6" },
            cafe: { type: "string", example: "665f1c2e9b1d8a0012a4b5aa" },
            name: { type: "string", example: "Cold Coffee" },
            description: { type: "string" },
            price: { type: "number", example: 120 },
            category: { type: "string", example: "Beverages" },
            image: { $ref: "#/components/schemas/FileObject" },
            isVeg: { type: "boolean" },
            isAvailable: {
              type: "boolean",
              description: "Owner's manual switch",
            },
            trackStock: { type: "boolean" },
            stock: { type: "integer", example: 25 },
            inStock: {
              type: "boolean",
              description: "true when stock tracking is off or stock > 0",
            },
            orderable: {
              type: "boolean",
              description:
                "isAvailable AND inStock — can students order it now?",
            },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        MenuItemPublic: {
          type: "object",
          properties: {
            _id: { type: "string" },
            name: { type: "string", example: "Cold Coffee" },
            description: { type: "string" },
            price: { type: "number", example: 120 },
            category: { type: "string", example: "Beverages" },
            image: { $ref: "#/components/schemas/FileObject" },
            isVeg: { type: "boolean" },
            isAvailable: { type: "boolean", example: true },
            inStock: { type: "boolean", example: true },
            orderable: { type: "boolean", example: true },
          },
        },
        PublicMenu: {
          type: "object",
          properties: {
            cafe: {
              type: "object",
              properties: {
                _id: { type: "string" },
                name: { type: "string", example: "Brew & Bites" },
                isOpen: { type: "boolean" },
              },
            },
            menu: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  category: { type: "string", example: "Beverages" },
                  items: {
                    type: "array",
                    items: { $ref: "#/components/schemas/MenuItemPublic" },
                  },
                },
              },
            },
          },
        },

        /* ---------------- ORDER ---------------- */
        OrderItemView: {
          type: "object",
          properties: {
            menuItem: { type: "string" },
            name: { type: "string", example: "Cold Coffee" },
            quantity: { type: "integer", example: 2 },
            price: { type: "number", example: 120 },
            lineTotal: { type: "number", example: 240 },
          },
        },
        OrderView: {
          type: "object",
          properties: {
            _id: { type: "string" },
            orderNumber: { type: "string", example: "M1K2A9F0B1" },
            status: {
              type: "string",
              enum: [
                "pending",
                "confirmed",
                "preparing",
                "ready",
                "delivered",
                "cancelled",
                "rejected",
              ],
            },
            cafe: {
              type: "object",
              properties: {
                _id: { type: "string" },
                name: { type: "string", nullable: true },
              },
            },
            student: {
              type: "object",
              properties: {
                _id: { type: "string" },
                name: { type: "string", nullable: true },
              },
            },
            orderMethod: { type: "string", enum: ["delivery", "self_pickup"] },
            deliveryAddress: {
              type: "object",
              nullable: true,
              properties: {
                hostel: { type: "string" },
                block: { type: "string" },
                roomNumber: { type: "string" },
                landmark: { type: "string" },
                phone: { type: "string" },
              },
            },
            notes: { type: "string", nullable: true },
            items: {
              type: "array",
              items: { $ref: "#/components/schemas/OrderItemView" },
            },
            summary: {
              type: "object",
              properties: {
                subtotal: { type: "number" },
                deliveryFee: { type: "number" },
                platformFee: { type: "number" },
                totalAmount: { type: "number" },
              },
            },
            paymentMethod: { type: "string", enum: ["online", "cash"] },
            paymentStatus: {
              type: "string",
              enum: ["pending", "paid", "failed", "refunded"],
            },
            rejectionReason: { type: "string", nullable: true },
            completedAt: {
              type: "string",
              format: "date-time",
              nullable: true,
            },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        OrderListView: {
          type: "object",
          properties: {
            orders: {
              type: "array",
              items: { $ref: "#/components/schemas/OrderView" },
            },
            pagination: { $ref: "#/components/schemas/Pagination" },
          },
        },
        CafeOrderSummaryView: {
          type: "object",
          properties: {
            todayEarnings: { type: "number", example: 1450 },
            todayOrders: { type: "integer", example: 12 },
            newOrders: { type: "integer", example: 3 },
            inProgress: { type: "integer", example: 4 },
          },
        },
        CafeTransactionView: {
          type: "object",
          properties: {
            _id: { type: "string" },
            orderNumber: { type: "string" },
            earning: { type: "number" },
            totalAmount: { type: "number" },
            paymentMethod: { type: "string", enum: ["online", "cash"] },
            student: {
              type: "object",
              properties: {
                _id: { type: "string" },
                name: { type: "string", nullable: true },
              },
            },
            itemsText: {
              type: "string",
              example: "Cold Coffee (x2), Sandwich (x1)",
            },
            completedAt: {
              type: "string",
              format: "date-time",
              nullable: true,
            },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        CafeOrderHistoryView: {
          type: "object",
          properties: {
            totalEarnings: { type: "number", example: 25400 },
            transactions: {
              type: "array",
              items: { $ref: "#/components/schemas/CafeTransactionView" },
            },
            pagination: { $ref: "#/components/schemas/Pagination" },
          },
        },
      },
      responses: {
        BadRequest: {
          description: "Validation failed",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
        Unauthorized: {
          description: "Invalid or expired token / wrong credentials",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
        Forbidden: {
          description: "Wrong role, deactivated account or invalid secret",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
        NotFound: {
          description: "Resource not found",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
        Conflict: {
          description: "Conflict with current state / already exists",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
        TooManyRequests: {
          description: "Rate limit exceeded",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
              example: { success: false, message: "Too many notification requests. Please slow down." },
            },
          },
        },
        InternalServerError: {
          description: "Unexpected server or persistence failure",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
              example: { success: false, message: "Internal Server Error" },
            },
          },
        },
        ServiceUnavailable: {
          description: "Required service temporarily unavailable",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
            },
          },
        },
      },
    },
  },

  apis: [path.join(__dirname, "../routers/**/*.{ts,js}"), path.join(__dirname, "../app/app.{ts,js}")],
});
