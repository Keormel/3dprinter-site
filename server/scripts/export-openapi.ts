/** Writes the OpenAPI document to openapi.json (for client generation / review). */
import { writeFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { generateOpenApiDocument } from '../src/openapi/registry.js';
import { env } from '../src/config/env.js';

createApp(); // registers all routes in the OpenAPI registry
writeFileSync('openapi.json', JSON.stringify(generateOpenApiDocument(env.API_BASE_URL), null, 2));
console.log('openapi.json written');
process.exit(0);
