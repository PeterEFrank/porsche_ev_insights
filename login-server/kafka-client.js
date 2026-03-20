/**
 * Kafka Client Initialization
 *
 * Provides singleton Kafka producer and consumer instances for messaging
 */

import { Kafka } from 'kafkajs';

const KAFKA_BROKERS = (process.env.KAFKA_BROKERS || 'localhost:9092').split(',');
const CLIENT_ID = process.env.KAFKA_CLIENT_ID || 'porsche-ev-insights';

// Initialize Kafka client
const kafka = new Kafka({
  clientId: CLIENT_ID,
  brokers: KAFKA_BROKERS,
  retry: {
    initialRetryTime: 300,
    retries: 8,
  },
});

// Producer instance
let producer = null;

export async function getProducer() {
  if (!producer) {
    producer = kafka.producer({
      allowAutoTopicCreation: true,
      transactionTimeout: 30000,
    });

    await producer.connect();
    console.log('[Kafka] Producer connected', {
      brokers: KAFKA_BROKERS,
      clientId: CLIENT_ID
    });
  }
  return producer;
}

// Consumer instance
let consumer = null;

export async function getConsumer(groupId) {
  if (!consumer) {
    consumer = kafka.consumer({
      groupId,
      sessionTimeout: 30000,
    });

    await consumer.connect();
    console.log('[Kafka] Consumer connected', {
      groupId,
      clientId: CLIENT_ID
    });
  }
  return consumer;
}

// Graceful shutdown
export async function disconnectKafka() {
  if (producer) {
    await producer.disconnect();
    console.log('[Kafka] Producer disconnected');
  }
  if (consumer) {
    await consumer.disconnect();
    console.log('[Kafka] Consumer disconnected');
  }
}

// Handle shutdown signals
process.on('SIGTERM', disconnectKafka);
process.on('SIGINT', disconnectKafka);
