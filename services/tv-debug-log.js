const MAX_LOGS = 250;
let nextId = 1;
const logs = [];

function sanitizeValue(value, depth = 0) {
    if (value == null) return value;
    if (depth > 3) return '[MaxDepth]';

    if (typeof value === 'string') {
        return value.slice(0, 1000);
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }

    if (Array.isArray(value)) {
        return value.slice(0, 25).map(item => sanitizeValue(item, depth + 1));
    }

    if (typeof value === 'object') {
        const output = {};
        for (const [key, item] of Object.entries(value).slice(0, 40)) {
            output[key] = sanitizeValue(item, depth + 1);
        }
        return output;
    }

    return String(value).slice(0, 1000);
}

function addLog(input = {}) {
    const entry = {
        id: nextId++,
        time: Date.now(),
        event: sanitizeValue(input.event || 'unknown'),
        level: sanitizeValue(input.level || 'info'),
        details: sanitizeValue(input.details || {}),
        userAgent: sanitizeValue(input.userAgent || ''),
        url: sanitizeValue(input.url || '')
    };

    logs.push(entry);
    if (logs.length > MAX_LOGS) {
        logs.splice(0, logs.length - MAX_LOGS);
    }

    return entry;
}

function getLogs(after = 0) {
    const afterId = Number(after) || 0;
    return logs.filter(entry => entry.id > afterId);
}

function clearLogs() {
    logs.length = 0;
    return { cleared: true };
}

module.exports = {
    addLog,
    getLogs,
    clearLogs
};
