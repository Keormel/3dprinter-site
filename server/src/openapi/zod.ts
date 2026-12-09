import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Adds .openapi() to all Zod schemas. Every schema file imports `z` from here.
extendZodWithOpenApi(z);

export { z };
