import { parentPort, workerData } from 'node:worker_threads';
import { extractGiftRows } from './gift-code-extraction.mjs';

try {
  parentPort.postMessage(extractGiftRows(workerData.config,workerData.body,workerData.time));
} catch (error) {
  parentPort.postMessage({error:error.message});
}
