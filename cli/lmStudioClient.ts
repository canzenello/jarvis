import fetch from 'node-fetch';

export interface ILmStudioConfig {
    llm_endpoint: string;
    model: string;
    fast_model?: string | undefined;
    heavy_model?: string | undefined;
    reasoning_effort?: 'low' | 'medium' | 'high' | undefined;
    stream?: boolean | undefined;
}

export interface ILmStudioCallOptions {
    model?: string | undefined;
    messages: any[];
    tools?: any[] | undefined;
    tool_choice?: any;
    max_tokens?: number | undefined;
    temperature?: number | undefined;
    stream?: boolean | undefined;
    reasoning_effort?: 'low' | 'medium' | 'high' | undefined;
    response_format?: any;
    timeoutMs?: number | undefined;
    signal?: AbortSignal | undefined;
    onToken?: ((delta: string) => void) | undefined;
    onToolCallDelta?: (() => void) | undefined;
}

export interface ILmStudioResult {
    message: {
        role: string;
        content: string;
        reasoning_content?: string | undefined;
        tool_calls?: any[] | undefined;
    };
    finish_reason: string;
    modelUsed: string;
}

export type IntentDomain =
    | 'email'
    | 'browser'
    | 'spotify'
    | 'ui_automation'
    | 'dev'
    | 'memory'
    | 'web'
    | 'models'
    | 'productivity'
    | 'system'
    | 'media'
    | 'chat';

export interface IIntentRoute {
    domain: IntentDomain;
    needs_tools: boolean;
}

// Tracks whether the active LM Studio endpoint accepts `reasoning_effort` so we
// only probe once if a loaded model/engine rejects it.
let supportsReasoningEffort: boolean | null = null;

export function getLmStudioBaseUrl(config: ILmStudioConfig): string {
    try {
        const u = new URL(config.llm_endpoint);
        return `${u.protocol}//${u.host}`;
    } catch {
        return 'http://localhost:1234';
    }
}

export function selectModelForTurn(
    config: ILmStudioConfig,
    opts: { needsVision?: boolean; isCoding?: boolean; isSimpleChat?: boolean; depth?: number }
): string {
    if ((opts.needsVision || opts.isCoding || (opts.depth ?? 0) >= 2) && config.heavy_model) {
        return config.heavy_model;
    }
    if (opts.isSimpleChat && config.fast_model) {
        return config.fast_model;
    }
    return config.model;
}

export async function listLmStudioModels(config: ILmStudioConfig, timeoutMs = 5000): Promise<{ baseUrl: string; models: string[]; current: string; error?: string }> {
    const baseUrl = getLmStudioBaseUrl(config);
    try {
        const res = await fetch(`${baseUrl}/v1/models`, { timeout: timeoutMs } as any);
        if (!res.ok) {
            return { baseUrl, models: [], current: config.model, error: `HTTP ${res.status} ${res.statusText}` };
        }
        const data: any = await res.json();
        const models: string[] = Array.isArray(data?.data) ? data.data.map((m: any) => String(m.id)).filter(Boolean) : [];
        return { baseUrl, models, current: config.model };
    } catch (e: any) {
        return { baseUrl, models: [], current: config.model, error: e.message };
    }
}

export async function switchLmStudioModel(
    config: ILmStudioConfig,
    requestedModel: string,
    onPersistModel: (newModel: string) => void
): Promise<string> {
    const target = requestedModel.trim();
    if (!target) {
        return 'Tell me which model name to switch to, Sir. Say "list models" to see what is loaded.';
    }

    const baseUrl = getLmStudioBaseUrl(config);
    const listed = await listLmStudioModels(config);
    let resolvedId = target;

    if (listed.models.length > 0) {
        const exact = listed.models.find(id => id.toLowerCase() === target.toLowerCase());
        const partial = listed.models.find(id => id.toLowerCase().includes(target.toLowerCase()));
        if (!exact && !partial) {
            return `No model matching "${target}" found at ${baseUrl}. Available models:\n${listed.models.map(m => `- ${m}`).join('\n')}`;
        }
        resolvedId = exact || partial || target;
    }

    try {
        const loadRes = await fetch(`${baseUrl}/api/v1/models/load`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: resolvedId })
        });
        if (!loadRes.ok) {
            const errBody = await loadRes.text();
            return `LM Studio rejected loading "${resolvedId}" (${loadRes.status}): ${errBody}. Still using "${config.model}".`;
        }
    } catch {
        // Older LM Studio versions auto-load on first chat request even if /api/v1/models/load is absent
    }

    onPersistModel(resolvedId);
    supportsReasoningEffort = null;
    return `Switched active LM Studio model to "${resolvedId}", Sir.`;
}

function formatLmStudioError(errBody: string): string {
    let detail = errBody;
    try {
        const parsed = JSON.parse(errBody);
        const outer: string = typeof parsed?.error === 'string' ? parsed.error : (parsed?.error?.message || errBody);
        detail = outer;
        const embeddedMatch = outer.match(/\{[\s\S]*\}/);
        const embedded = embeddedMatch ? JSON.parse(embeddedMatch[0])?.error : null;
        if (embedded?.type === 'exceed_context_size_error') {
            const { n_prompt_tokens, n_ctx } = embedded;
            detail = `The current model is loaded with only a ${n_ctx}-token context, but this request needs ${n_prompt_tokens} tokens. Increase the context length in LM Studio or switch to a model with a bigger context window.`;
        }
    } catch {
        // Keep raw body text
    }
    return detail;
}

function safeJsonRepair(raw: string): any {
    try {
        return JSON.parse(raw);
    } catch {
        const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        return JSON.parse(cleaned);
    }
}

async function consumeSseStream(
    response: any,
    onToken?: (delta: string) => void,
    onToolCallDelta?: () => void
): Promise<{ message: ILmStudioResult['message']; finish_reason: string }> {
    let content = '';
    let reasoningContent = '';
    let finishReason = 'stop';
    const toolCallsByIndex: Record<number, { id: string; type: string; function: { name: string; arguments: string } }> = {};
    let buffer = '';

    for await (const rawChunk of response.body) {
        buffer += rawChunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;

            let parsed: any;
            try {
                parsed = JSON.parse(payload);
            } catch {
                continue;
            }

            const choice = parsed?.choices?.[0];
            if (!choice) continue;
            if (choice.finish_reason) finishReason = choice.finish_reason;

            const delta = choice.delta || choice.message;
            if (!delta) continue;

            if (typeof delta.content === 'string' && delta.content.length > 0) {
                content += delta.content;
                if (onToken) onToken(delta.content);
            }
            if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
                reasoningContent += delta.reasoning_content;
            }
            if (Array.isArray(delta.tool_calls)) {
                if (onToolCallDelta) onToolCallDelta();
                for (const tc of delta.tool_calls) {
                    const idx = typeof tc.index === 'number' ? tc.index : 0;
                    if (!toolCallsByIndex[idx]) {
                        toolCallsByIndex[idx] = {
                            id: tc.id || `call_${Date.now()}_${idx}`,
                            type: tc.type || 'function',
                            function: { name: '', arguments: '' }
                        };
                    }
                    if (tc.id) toolCallsByIndex[idx].id = tc.id;
                    if (tc.function?.name) toolCallsByIndex[idx].function.name += tc.function.name;
                    if (typeof tc.function?.arguments === 'string') {
                        toolCallsByIndex[idx].function.arguments += tc.function.arguments;
                    }
                }
            }
        }
    }

    const toolCalls = Object.keys(toolCallsByIndex)
        .map(k => Number(k))
        .sort((a, b) => a - b)
        .map(k => toolCallsByIndex[k])
        .filter(tc => Boolean(tc.function.name));

    return {
        message: {
            role: 'assistant',
            content,
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
        },
        finish_reason: finishReason
    };
}

export async function callLmStudioChat(
    config: ILmStudioConfig,
    options: ILmStudioCallOptions
): Promise<ILmStudioResult> {
    if (options.signal?.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
    }

    const modelToUse = options.model || config.model;
    const hasTools = Array.isArray(options.tools) && options.tools.length > 0;
    const shouldStream = Boolean(options.stream && options.onToken);
    const desiredEffort = options.reasoning_effort ?? config.reasoning_effort;

    const buildBody = (includeReasoningEffort: boolean) => {
        const body: any = {
            model: modelToUse,
            messages: options.messages,
            max_tokens: options.max_tokens ?? (hasTools ? 1200 : 1536),
            temperature: options.temperature ?? (hasTools ? 0.15 : 0.65),
            stream: shouldStream
        };
        if (hasTools) {
            body.tools = options.tools;
            body.tool_choice = options.tool_choice ?? 'auto';
        }
        if (options.response_format) {
            body.response_format = options.response_format;
        }
        if (includeReasoningEffort && desiredEffort && supportsReasoningEffort !== false) {
            body.reasoning_effort = desiredEffort;
        }
        return body;
    };

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const executeRequest = async (includeEffort: boolean) => {
        const timeout = options.timeoutMs ? setTimeout(() => controller.abort(), options.timeoutMs) : null;
        try {
            return await fetch(config.llm_endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildBody(includeEffort)),
                signal: controller.signal as any
            });
        } finally {
            if (timeout) clearTimeout(timeout);
        }
    };

    try {
        let response = await executeRequest(true);
        if (!response.ok) {
            const errBody = await response.text();
            if (response.status === 400 && /reasoning_effort/i.test(errBody)) {
                supportsReasoningEffort = false;
                response = await executeRequest(false);
                if (!response.ok) {
                    const retryErr = await response.text();
                    throw new Error(`LLM Error: ${formatLmStudioError(retryErr)}`);
                }
            } else {
                throw new Error(`LLM Error: ${formatLmStudioError(errBody)}`);
            }
        } else if (desiredEffort && supportsReasoningEffort === null) {
            supportsReasoningEffort = true;
        }

        if (shouldStream && response.body) {
            const streamed = await consumeSseStream(response, options.onToken, options.onToolCallDelta);
            return { ...streamed, modelUsed: modelToUse };
        }

        const rawText = await response.text();
        const data: any = safeJsonRepair(rawText);
        const msg = data?.choices?.[0]?.message;
        if (!msg) throw new Error('No message content in LLM response');

        return {
            message: {
                role: msg.role || 'assistant',
                content: typeof msg.content === 'string' ? msg.content : '',
                ...(typeof msg.reasoning_content === 'string' ? { reasoning_content: msg.reasoning_content } : {}),
                ...(Array.isArray(msg.tool_calls) ? { tool_calls: msg.tool_calls } : {})
            },
            finish_reason: data?.choices?.[0]?.finish_reason || 'stop',
            modelUsed: modelToUse
        };
    } finally {
        options.signal?.removeEventListener('abort', onExternalAbort);
    }
}

export async function routeIntentWithLmStudio(
    config: ILmStudioConfig,
    userInput: string,
    signal?: AbortSignal | undefined
): Promise<IIntentRoute | null> {
    const modelForRouting = config.fast_model || config.model;
    try {
        const res = await callLmStudioChat(config, {
            model: modelForRouting,
            max_tokens: 90,
            temperature: 0,
            stream: false,
            timeoutMs: 4500,
            signal,
            response_format: {
                type: 'json_schema',
                json_schema: {
                    name: 'intent_route',
                    strict: true,
                    schema: {
                        type: 'object',
                        properties: {
                            domain: {
                                type: 'string',
                                enum: ['email', 'browser', 'spotify', 'ui_automation', 'dev', 'memory', 'web', 'models', 'productivity', 'system', 'media', 'chat']
                            },
                            needs_tools: { type: 'boolean' }
                        },
                        required: ['domain', 'needs_tools'],
                        additionalProperties: false
                    }
                }
            },
            messages: [
                {
                    role: 'system',
                    content: 'Classify the user request into the best domain for a desktop AI assistant. Pick "chat" with needs_tools=false only for pure conversation/knowledge questions that need no apps, web, files, or device actions.'
                },
                { role: 'user', content: userInput }
            ]
        });

        const parsed = safeJsonRepair(res.message.content);
        if (parsed && typeof parsed.domain === 'string' && typeof parsed.needs_tools === 'boolean') {
            return parsed as IIntentRoute;
        }
        return null;
    } catch {
        return null;
    }
}
