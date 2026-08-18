import { Kafka, CompressionTypes, type Producer } from 'kafkajs'

let _producer: Producer | null = null

const kafka = new Kafka({
  clientId: 'logpulse-backend',
  brokers: (process.env['KAFKA_BROKERS'] ?? 'localhost:9092').split(','),
  retry: { retries: 5 },
})

export async function getProducer(): Promise<Producer> {
  if (!_producer) {
    _producer = kafka.producer({
      idempotent: true,
    })
    await _producer.connect()
    console.log('[kafka] producer connected')
  }
  return _producer
}

/** Sends log entries to the shared logs topic, partitioned by project_id. */
export async function sendToKafka(projectId: string, messages: unknown[]): Promise<void> {
  const producer = await getProducer()
  await producer.send({
    topic: 'logs',
    messages: messages.map(m => ({
      key: projectId,
      value: JSON.stringify(m),
    })),
    compression: CompressionTypes.LZ4,
  })
}

export { kafka }
