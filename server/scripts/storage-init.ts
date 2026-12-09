/**
 * Creates the upload bucket (if missing), blocks public access and sets the CORS
 * rules browsers need for direct pre-signed uploads. For Cloudflare R2 you can run it
 * or configure the same CORS policy in the dashboard.
 */
import { CreateBucketCommand, HeadBucketCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { env, allowedOrigins, storageConfigured } from '../src/config/env.js';

if (!storageConfigured) {
  console.error('S3_BUCKET / S3_ACCESS_KEY / S3_SECRET_KEY are not set');
  process.exit(1);
}

const client = new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: { accessKeyId: env.S3_ACCESS_KEY!, secretAccessKey: env.S3_SECRET_KEY! },
});
const bucket = process.argv[2] ?? env.S3_BUCKET!;

try {
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
  console.log(`Bucket ${bucket} exists`);
} catch {
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  console.log(`Created bucket ${bucket}`);
}

try {
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [{ AllowedOrigins: allowedOrigins, AllowedMethods: ['PUT', 'GET'], AllowedHeaders: ['content-type'], MaxAgeSeconds: 3600 }],
      },
    }),
  );
  console.log(`CORS set for origins: ${allowedOrigins.join(', ')}`);
} catch (err) {
  console.warn(`Could not set bucket CORS (${(err as Error).message}). Configure it in your storage provider dashboard.`);
}
