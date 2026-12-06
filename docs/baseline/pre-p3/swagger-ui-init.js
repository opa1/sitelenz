
window.onload = function() {
  // Build a system
  let url = window.location.search.match(/url=([^&]+)/);
  if (url && url.length > 1) {
    url = decodeURIComponent(url[1]);
  } else {
    url = window.location.origin;
  }
  let options = {
  "swaggerDoc": {
    "openapi": "3.0.0",
    "paths": {
      "/health": {
        "get": {
          "operationId": "HealthController_check",
          "parameters": [],
          "responses": {
            "200": {
              "description": "Service is up",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "status": "ok",
                      "network": "testnet",
                      "version": "1.0.0",
                      "timestamp": "2026-09-02T12:00:00.000Z",
                      "architecture": "v2",
                      "endpoints": 10
                    }
                  }
                }
              }
            }
          },
          "summary": "Health check",
          "tags": [
            "health"
          ]
        }
      },
      "/.well-known/x402": {
        "get": {
          "operationId": "WellKnownController_x402",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "WellKnown"
          ]
        }
      },
      "/v1/analyze": {
        "get": {
          "description": "Returns every analyze endpoint, its current price, and its result path. No x402 payment required.",
          "operationId": "DiscoveryController_list",
          "parameters": [],
          "responses": {
            "200": {
              "description": "Endpoint catalog",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "endpoints": [
                        {
                          "path": "/v1/analyze/technology",
                          "method": "POST",
                          "price": "$0.002",
                          "description": "Detects frontend frameworks, CMS, CDN, analytics, payment providers, CSS libraries, and fonts from HTTP headers, DOM markers, and script analysis.",
                          "async": true,
                          "resultPath": "/v1/analyze/technology/:id/result"
                        }
                      ]
                    }
                  }
                }
              }
            }
          },
          "summary": "Catalog every /v1/analyze/* endpoint",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/technology": {
        "post": {
          "description": "Queues a lightweight technology-detection job (plain HTTP fetch, no browser). Detects frontend frameworks, CMS, CDN, analytics, payment providers, CSS libraries, and fonts. Requires an x402 payment of $0.002, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "TechnologyController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.002, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/technology",
                        "description": "SiteLenz technology analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's technology stack",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "TechnologyController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/technology/{id}": {
        "get": {
          "operationId": "TechnologyController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get technology analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/technology/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "TechnologyController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the technology analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/technology/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "TechnologyController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed technology analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/seo": {
        "post": {
          "description": "Queues a lightweight SEO-analysis job (plain HTTP fetch, no browser). Inspects title, meta description, canonical, robots directives, Open Graph, Twitter cards, heading structure, image alt coverage, and structured data. Requires an x402 payment of $0.003, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "SeoController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.003, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/seo",
                        "description": "SiteLenz seo analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's on-page SEO",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "SeoController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/seo/{id}": {
        "get": {
          "operationId": "SeoController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get seo analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/seo/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "SeoController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the seo analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/seo/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "SeoController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed seo analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/security": {
        "post": {
          "description": "Queues a lightweight security-analysis job (plain HTTP fetch, no browser). Audits HTTP security headers (HSTS, CSP, X-Frame-Options, Referrer-Policy), HTTPS status, and mixed content. Requires an x402 payment of $0.002, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "SecurityController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.002, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/security",
                        "description": "SiteLenz security analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's HTTP security posture",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "SecurityController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/security/{id}": {
        "get": {
          "operationId": "SecurityController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get security analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/security/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "SecurityController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the security analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/security/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "SecurityController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed security analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/business": {
        "post": {
          "description": "Queues a lightweight business-analysis job (plain HTTP fetch, no browser). Extracts business name, description, contact info, social links, pricing signals, CTA text, and business model indicators. Requires an x402 payment of $0.003, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "BusinessController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.003, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/business",
                        "description": "SiteLenz business analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's business signals",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "BusinessController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/business/{id}": {
        "get": {
          "operationId": "BusinessController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get business analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/business/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "BusinessController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the business analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/business/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "BusinessController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed business analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/performance": {
        "post": {
          "description": "Queues a full Playwright + Lighthouse performance-analysis job. Runs a full Lighthouse audit to collect Core Web Vitals (LCP, CLS, FCP, TBT, TTFB), page weight, resource inventory, and third-party domain analysis. Requires an x402 payment of $0.015, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "PerformanceController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.015, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/performance",
                        "description": "SiteLenz performance analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "20000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's performance",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "PerformanceController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/performance/{id}": {
        "get": {
          "operationId": "PerformanceController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get performance analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/performance/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "PerformanceController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the performance analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/performance/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "PerformanceController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed performance analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ux-accessibility": {
        "post": {
          "description": "Queues a full Playwright + Lighthouse UX/accessibility-analysis job. Evaluates mobile viewport configuration, navigation structure, form detection, CTA presence, reading metrics, and Lighthouse accessibility audit scores. Requires an x402 payment of $0.008, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "UxAccessibilityController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.008, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/ux-accessibility",
                        "description": "SiteLenz ux-accessibility analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Analyze a website's UX and accessibility",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "UxAccessibilityController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ux-accessibility/{id}": {
        "get": {
          "operationId": "UxAccessibilityController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get ux-accessibility analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ux-accessibility/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "UxAccessibilityController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the ux-accessibility analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ux-accessibility/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "UxAccessibilityController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed ux-accessibility analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/screenshots": {
        "post": {
          "description": "Queues a Playwright screenshot job. Captures full desktop (1280x720) and mobile (390x844) viewport screenshots via headless Chromium and returns Cloudinary-hosted image URLs. Requires an x402 payment of $0.01, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "ScreenshotsController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.01, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/screenshots",
                        "description": "SiteLenz screenshots analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "10000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Capture desktop and mobile screenshots of a website",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "ScreenshotsController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/screenshots/{id}": {
        "get": {
          "operationId": "ScreenshotsController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get screenshots analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/screenshots/{id}/result": {
        "get": {
          "description": "Returns { desktop, mobile } once the job has completed, each either a Cloudinary-hosted screenshot or null if that capture failed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "ScreenshotsController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - { desktop, mobile } result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object",
                    "example": {
                      "desktop": {
                        "url": "https://res.cloudinary.com/sitelenz/image/upload/v1/sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-desktop.png",
                        "cloudinaryPublicId": "sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-desktop",
                        "takenAt": "2026-09-08T12:00:00.000Z"
                      },
                      "mobile": {
                        "url": "https://res.cloudinary.com/sitelenz/image/upload/v1/sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-mobile.png",
                        "cloudinaryPublicId": "sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-mobile",
                        "takenAt": "2026-09-08T12:00:00.000Z"
                      }
                    }
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the screenshots result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/screenshots/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "ScreenshotsController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed screenshots analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ai-summary": {
        "post": {
          "description": "Crawls the URL, runs all six analyzers, and returns an AI-generated summary with strengths, weaknesses, notable findings, and recommendations. Requires an x402 payment of $0.035, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "AiSummaryController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.035, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/ai-summary",
                        "description": "SiteLenz ai-summary analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "50000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get an AI-generated summary of a website's analysis",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "AiSummaryController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ai-summary/{id}": {
        "get": {
          "operationId": "AiSummaryController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get ai-summary analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ai-summary/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "AiSummaryController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the ai-summary result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/ai-summary/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "AiSummaryController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed ai-summary analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/standard": {
        "post": {
          "description": "Queues the full pipeline: a Playwright crawl, a desktop screenshot, all six analyzers (technology, SEO, security, performance, business, UX), and an AI interpretation. Requires an x402 payment of $0.40, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "StandardController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.40, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/standard",
                        "description": "SiteLenz standard analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "400000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Run a full standard website analysis",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "StandardController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/standard/{id}": {
        "get": {
          "operationId": "StandardController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get standard analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/standard/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed: website info, all six analyzer sections, ai, and a desktop screenshot. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "StandardController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the standard analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/standard/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "StandardController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed standard analyze job",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/full": {
        "post": {
          "description": "Queues the full pipeline in deep mode: a Playwright crawl, desktop and mobile screenshots, all six analyzers in deep mode (JS dependency tree, robots.txt/sitemap/hreflang, TLS/cookie audit, resource inventory/third-party analysis, nav/footer/pricing extraction, mobile UX/reading experience), and an expanded AI interpretation. Requires an x402 payment of $0.80, enforced via the PAYMENT-SIGNATURE header.",
          "operationId": "FullController_create",
          "parameters": [],
          "requestBody": {
            "required": true,
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/CreateAnalyzeJobDto"
                }
              }
            }
          },
          "responses": {
            "200": {
              "description": "Analyze job queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobCreatedResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "Request body failed validation, or the URL is invalid/unsafe",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "INVALID_URL",
                        "message": "Malformed URL"
                      }
                    }
                  }
                }
              }
            },
            "402": {
              "description": "Payment required - $0.80, raw x402 PaymentRequired body",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "x402Version": 2,
                      "error": "Payment required",
                      "resource": {
                        "url": "/v1/analyze/full",
                        "description": "SiteLenz full analysis",
                        "mimeType": "application/json"
                      },
                      "accepts": [
                        {
                          "scheme": "exact",
                          "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe",
                          "asset": "10458941",
                          "amount": "800000",
                          "payTo": "RECEIVER_ALGORAND_ADDRESS",
                          "maxTimeoutSeconds": 60,
                          "extra": {}
                        }
                      ]
                    }
                  }
                }
              }
            },
            "429": {
              "description": "Rate limited (10/min per IP on this endpoint, or 200/min globally)",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "RATE_LIMITED",
                        "message": "Too many requests. Please slow down."
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Run a comprehensive deep website analysis",
          "tags": [
            "analyze"
          ]
        },
        "get": {
          "operationId": "FullController_discover",
          "parameters": [],
          "responses": {
            "200": {
              "description": ""
            }
          },
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/full/{id}": {
        "get": {
          "operationId": "FullController_getJob",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job found",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeJobStatusResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get full analyze job status and progress",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/full/{id}/result": {
        "get": {
          "description": "Returns the stored result once the job has completed: website info, all six analyzer sections in deep mode, ai, and desktop + mobile screenshots. No x402 payment is required here - the job was already paid for when it was created.",
          "operationId": "FullController_getResult",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job completed - full stored result JSON",
              "content": {
                "application/json": {
                  "schema": {
                    "type": "object"
                  }
                }
              }
            },
            "202": {
              "description": "Job has not completed yet (or it failed)",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/AnalyzeResultPendingResponseDto"
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Get the full analysis result",
          "tags": [
            "analyze"
          ]
        }
      },
      "/v1/analyze/full/{id}/retry": {
        "post": {
          "description": "Re-queues a previously failed job for the same URL. No x402 payment is required. Only jobs currently in the \"failed\" state can be retried.",
          "operationId": "FullController_retry",
          "parameters": [
            {
              "name": "id",
              "required": true,
              "in": "path",
              "schema": {
                "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
                "type": "string"
              }
            }
          ],
          "responses": {
            "200": {
              "description": "Job reset and re-queued",
              "content": {
                "application/json": {
                  "schema": {
                    "$ref": "#/components/schemas/RetryAnalyzeJobResponseDto"
                  }
                }
              }
            },
            "400": {
              "description": "The job is not currently in the \"failed\" state",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "ANALYSIS_NOT_FAILED",
                        "message": "Only failed analyses can be retried"
                      }
                    }
                  }
                }
              }
            },
            "404": {
              "description": "No analyze job exists with this id",
              "content": {
                "application/json": {
                  "schema": {
                    "example": {
                      "error": {
                        "code": "NOT_FOUND",
                        "message": "Analyze job \"sl_aj_xxx\" not found"
                      }
                    }
                  }
                }
              }
            }
          },
          "summary": "Retry a failed full analyze job",
          "tags": [
            "analyze"
          ]
        }
      }
    },
    "info": {
      "title": "SiteLenz",
      "description": "SiteLenz is a pay-per-request Website Intelligence API. Give it a URL and get structured analysis of its technology, SEO, security, business, UX/accessibility, performance, screenshots, and more. Built for applications and AI agents, with each request paid in USDC through x402.",
      "version": "1.0",
      "contact": {}
    },
    "tags": [],
    "servers": [
      {
        "url": "https://api.sitelenz.online"
      }
    ],
    "components": {
      "schemas": {
        "CreateAnalyzeJobDto": {
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "description": "The website URL to analyze",
              "example": "https://example.com"
            },
            "webhookUrl": {
              "type": "string",
              "description": "HTTPS URL to notify when the job completes",
              "example": "https://myapp.com/webhooks/sitelenz"
            }
          },
          "required": [
            "url"
          ]
        },
        "AnalyzeJobCreatedResponseDto": {
          "type": "object",
          "properties": {
            "analyzeJobId": {
              "type": "string",
              "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2"
            },
            "status": {
              "type": "string",
              "enum": [
                "queued",
                "running",
                "completed",
                "failed"
              ],
              "example": "queued"
            },
            "endpoint": {
              "type": "string",
              "example": "technology"
            },
            "createdAt": {
              "type": "string",
              "example": "2026-09-08T12:00:00.000Z"
            }
          },
          "required": [
            "analyzeJobId",
            "status",
            "endpoint",
            "createdAt"
          ]
        },
        "AnalyzeJobStatusResponseDto": {
          "type": "object",
          "properties": {
            "analyzeJobId": {
              "type": "string",
              "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2"
            },
            "endpoint": {
              "type": "string",
              "example": "technology"
            },
            "status": {
              "type": "string",
              "enum": [
                "queued",
                "running",
                "completed",
                "failed"
              ],
              "example": "running"
            },
            "progressStage": {
              "type": "string",
              "example": "analyzing"
            },
            "createdAt": {
              "type": "string",
              "example": "2026-09-08T12:00:00.000Z"
            },
            "completedAt": {
              "type": "string",
              "example": null,
              "nullable": true
            },
            "errorMessage": {
              "type": "string",
              "description": "Present only when status is \"failed\" - the error that ended the job",
              "example": "Unable to reach https://example.com: getaddrinfo ENOTFOUND"
            }
          },
          "required": [
            "analyzeJobId",
            "endpoint",
            "status",
            "progressStage",
            "createdAt",
            "completedAt"
          ]
        },
        "AnalyzeResultPendingResponseDto": {
          "type": "object",
          "properties": {
            "analyzeJobId": {
              "type": "string",
              "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2"
            },
            "status": {
              "type": "string",
              "enum": [
                "queued",
                "running",
                "failed"
              ],
              "example": "running",
              "description": "Current status. Never \"completed\" for this response shape - a completed job returns the result body directly instead."
            },
            "message": {
              "type": "string",
              "example": "Analysis not yet complete"
            }
          },
          "required": [
            "analyzeJobId",
            "status",
            "message"
          ]
        },
        "RetryAnalyzeJobResponseDto": {
          "type": "object",
          "properties": {
            "analyzeJobId": {
              "type": "string",
              "example": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2"
            },
            "status": {
              "type": "string",
              "enum": [
                "queued",
                "running",
                "completed",
                "failed"
              ],
              "example": "queued"
            },
            "endpoint": {
              "type": "string",
              "example": "technology"
            },
            "retried": {
              "type": "boolean",
              "example": true
            }
          },
          "required": [
            "analyzeJobId",
            "status",
            "endpoint",
            "retried"
          ]
        }
      }
    }
  },
  "customOptions": {}
};
  url = options.swaggerUrl || url
  let urls = options.swaggerUrls
  let customOptions = options.customOptions
  let spec1 = options.swaggerDoc
  let swaggerOptions = {
    spec: spec1,
    url: url,
    urls: urls,
    dom_id: '#swagger-ui',
    deepLinking: true,
    presets: [
      SwaggerUIBundle.presets.apis,
      SwaggerUIStandalonePreset
    ],
    plugins: [
      SwaggerUIBundle.plugins.DownloadUrl
    ],
    layout: "StandaloneLayout"
  }
  for (let attrname in customOptions) {
    swaggerOptions[attrname] = customOptions[attrname];
  }
  let ui = SwaggerUIBundle(swaggerOptions)

  if (customOptions.initOAuth) {
    ui.initOAuth(customOptions.initOAuth)
  }

  if (customOptions.authAction) {
    ui.authActions.authorize(customOptions.authAction)
  }
  
  window.ui = ui
}
