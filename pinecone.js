const DEFAULT_INDEX = 'vaultelf-memory';
const DEFAULT_NAMESPACE = 'vaultelf';
const DEFAULT_DISCOVERY_URL = 'http://sprite.internal/v1/gateway/list';
const API_VERSION = '2026-10';

function trimSlash(value = '') {
  return String(value).replace(/\/+$/, '');
}

function receiptText(receipt) {
  return [
    `Project: ${receipt.project}`,
    `Title: ${receipt.title}`,
    `Surface: ${receipt.surface}`,
    `Observed: ${receipt.observed}`,
    `Team reply: ${receipt.teamReply}`,
    `Status: ${receipt.status}`,
    `Severity: ${receipt.severity}`,
    `Reasons: ${(receipt.reasons || []).join(' ')}`,
    `Hash: ${receipt.hash}`,
  ].join('\n');
}

function inputText(input = {}) {
  return [
    `Project: ${input.project || ''}`,
    `Title: ${input.title || ''}`,
    `Surface: ${input.surface || ''}`,
    `Observed: ${input.observed || ''}`,
    `Team reply: ${input.teamReply || ''}`,
    `Severity: ${input.severity || 'Low'}`,
  ].join('\n');
}

function findPineconeConnection(payload) {
  const candidates = [
    ...(Array.isArray(payload?.connections) ? payload.connections : []),
    ...(Array.isArray(payload?.connectors) ? payload.connectors : []),
    ...(Array.isArray(payload) ? payload : []),
  ];
  return candidates.find((candidate) => {
    const label = [candidate.provider, candidate.provider_id, candidate.id, candidate.name, candidate.display_name]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return label.includes('pinecone');
  });
}

export function createPineconeMemory(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const env = options.env || process.env;
  const indexName = options.indexName || env.PINECONE_INDEX_NAME || DEFAULT_INDEX;
  const namespace = options.namespace || env.PINECONE_NAMESPACE || DEFAULT_NAMESPACE;
  const discoveryUrl = options.discoveryUrl || env.PINECONE_CONNECTOR_DISCOVERY_URL || DEFAULT_DISCOVERY_URL;
  let gatewayBaseUrl = trimSlash(options.gatewayBaseUrl || env.PINECONE_GATEWAY_BASE_URL || '');
  let dataGatewayBaseUrl = trimSlash(options.dataGatewayBaseUrl || env.PINECONE_DATA_GATEWAY_BASE_URL || '');
  let cachedStatus = null;
  let cachedAt = 0;

  async function request(baseUrl, path, init = {}) {
    if (!baseUrl) throw new Error('pinecone_connector_not_assigned');
    const response = await fetchImpl(`${trimSlash(baseUrl)}${path}`, {
      ...init,
      signal: init.signal || AbortSignal.timeout(25000),
      headers: {
        'content-type': 'application/json',
        'x-pinecone-api-version': API_VERSION,
        ...(init.headers || {}),
      },
    });
    const text = await response.text();
    let body = {};
    if (text) {
      try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
    }
    if (!response.ok) {
      const error = new Error(`pinecone_gateway_${response.status}`);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  async function discover() {
    if (gatewayBaseUrl) return gatewayBaseUrl;
    const response = await fetchImpl(discoveryUrl, {
      signal: AbortSignal.timeout(3000),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`pinecone_discovery_${response.status}`);
    const payload = await response.json();
    const connection = findPineconeConnection(payload);
    gatewayBaseUrl = trimSlash(
      connection?.gateway_base_url || connection?.gatewayBaseUrl || connection?.gateway_url || connection?.url || '',
    );
    if (!gatewayBaseUrl) throw new Error('pinecone_connector_not_assigned');
    return gatewayBaseUrl;
  }

  async function describeIndex() {
    const base = await discover();
    return request(base, `/indexes/${encodeURIComponent(indexName)}`, { method: 'GET' });
  }

  async function status(force = false) {
    if (!force && cachedStatus && Date.now() - cachedAt < 30000) return cachedStatus;
    try {
      const base = await discover();
      const list = await request(base, '/indexes', { method: 'GET' });
      const indexes = Array.isArray(list.indexes) ? list.indexes : [];
      let index = indexes.find((item) => item.name === indexName) || null;
      if (!index) {
        try { index = await describeIndex(); } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      cachedStatus = {
        connected: true,
        provider: 'pinecone',
        gateway: 'fly-sprites-connector',
        index: indexName,
        indexExists: Boolean(index),
        indexReady: Boolean(index?.status?.ready),
        namespace,
        error: null,
      };
    } catch (error) {
      cachedStatus = {
        connected: false,
        provider: 'pinecone',
        gateway: 'fly-sprites-connector',
        index: indexName,
        indexExists: false,
        indexReady: false,
        namespace,
        error: error.message,
      };
    }
    cachedAt = Date.now();
    return cachedStatus;
  }

  async function ensureIndex() {
    const base = await discover();
    let index;
    try {
      index = await describeIndex();
    } catch (error) {
      if (error.status !== 404) throw error;
      index = await request(base, '/indexes', {
        method: 'POST',
        body: JSON.stringify({
          name: indexName,
          schema: {
            fields: {
              chunk_text: {
                type: 'string',
                full_text_search: { language: 'en' },
                embed: {},
              },
            },
          },
        }),
      });
    }

    for (let attempt = 0; attempt < 15 && !index?.status?.ready; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      index = await describeIndex();
    }
    cachedStatus = null;
    return {
      connected: true,
      provider: 'pinecone',
      index: indexName,
      indexExists: true,
      indexReady: Boolean(index?.status?.ready),
      host: index?.host || null,
      namespace,
    };
  }

  async function dataBase() {
    if (dataGatewayBaseUrl) return dataGatewayBaseUrl;
    return discover();
  }

  async function searchSimilar(input, topK = 3) {
    const base = await dataBase();
    const body = await request(base, `/indexes/${encodeURIComponent(indexName)}/namespaces/${encodeURIComponent(namespace)}/documents/search`, {
      method: 'POST',
      body: JSON.stringify({
        top_k: topK,
        score_by: [{ type: 'embed', fields: ['chunk_text'], query: inputText(input) }],
        include_fields: ['chunk_text', 'category', 'status', 'severity', 'hash', 'receipt_id'],
      }),
    });
    const rawMatches = body.matches || body.result?.matches || body.hits || [];
    return rawMatches.map((match) => ({
      id: match._id || match.id || match.fields?.receipt_id || null,
      score: match._score ?? match.score ?? null,
      status: match.status || match.fields?.status || match.metadata?.status || null,
      severity: match.severity || match.fields?.severity || match.metadata?.severity || null,
      hash: match.hash || match.fields?.hash || match.metadata?.hash || null,
      text: String(match.chunk_text || match.fields?.chunk_text || match.metadata?.chunk_text || '').slice(0, 500),
    }));
  }

  async function rememberReceipts(receipts) {
    const documents = receipts.slice(0, 96).map((receipt) => ({
      _id: receipt.id,
      chunk_text: receiptText(receipt),
      category: receipt.status,
      status: receipt.status,
      severity: receipt.severity,
      hash: receipt.hash,
      receipt_id: receipt.id,
    }));
    if (documents.length === 0) return { upserted: 0 };
    const base = await dataBase();
    const body = await request(base, `/indexes/${encodeURIComponent(indexName)}/namespaces/${encodeURIComponent(namespace)}/documents/upsert`, {
      method: 'POST',
      body: JSON.stringify({ documents }),
    });
    return { upserted: documents.length, response: body };
  }

  return { status, ensureIndex, searchSimilar, rememberReceipts, indexName, namespace };
}
