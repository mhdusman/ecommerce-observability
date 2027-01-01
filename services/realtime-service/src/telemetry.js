const { NodeSDK } = require('@opentelemetry/sdk-node');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const { ATTR_SERVICE_NAME } = require('@opentelemetry/semantic-conventions');

const serviceName = process.env.SERVICE_NAME || 'unknown-service';

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
  }),

  traceExporter: new OTLPTraceExporter({
    url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || 'http://otel-collector:4318/v1/traces',
  }),

  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-fs': {
        enabled: false,
      },
    }),
  ],
});

let started = false;

const startPromise = Promise.resolve()
  .then(() => sdk.start())
  .then(() => {
    started = true;
    console.log(`OpenTelemetry initialized for ${serviceName}`);
  })
  .catch((err) => {
    console.error('OpenTelemetry startup failed:', err);

    if (process.env.OTEL_REQUIRED === 'true') {
      process.exitCode = 1;
    }
  });

async function shutdownTelemetry() {
  await startPromise;

  if (started) {
    await sdk.shutdown();
    started = false;
    console.log('OpenTelemetry shutdown completed');
  }
}

module.exports = { shutdownTelemetry };
