// Must be the first import of the entry point: sets the service name before the logger loads.
process.env.SERVICE_NAME ??= 'worker';
