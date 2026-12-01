
const openRouterUrl = "https://openrouter.ai/api/v1/chat/completions";

const getRetryAfterSeconds = (headers) => {
    const retryAfter = headers.get("retry-after");

    if (retryAfter) {
        const retryAfterSeconds = Number(retryAfter);
        if (Number.isFinite(retryAfterSeconds)) {
            return Math.max(0, Math.ceil(retryAfterSeconds));
        }

        const retryAt = Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) {
            return Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
        }
    }

    const resetAt = Number(headers.get("x-ratelimit-reset"));
    if (Number.isFinite(resetAt) && resetAt > 0) {
        return Math.max(0, Math.ceil((resetAt - Date.now()) / 1000));
    }

    return null;
};

const formatWait = (seconds) => {
    if (seconds < 60) {
        const waitSeconds = Math.max(1, seconds);
        return `about ${waitSeconds} second${waitSeconds === 1 ? "" : "s"}`;
    }
    if (seconds < 3600) {
        const minutes = Math.ceil(seconds / 60);
        return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
    }
    const hours = Math.ceil(seconds / 3600);
    return `about ${hours} hour${hours === 1 ? "" : "s"}`;
};

const generateResponse = async (prompt) => {
    if (!process.env.OPENROUTER_API_KEY) {
        const error = new Error(
            "OpenRouter API key is missing in server environment variables."
        );
        error.statusCode = 500;
        throw error;
    }

    const res = await fetch(openRouterUrl, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: process.env.OPENROUTER_MODEL || "google/gemma-4-31b-it:free",
            messages: [
                {
                    role: "system",
                    content:
                        "Return only one valid raw JSON object. Do not use Markdown or code fences. The JSON must contain the required fields and complete HTML. Keep the website implementation concise, complete, and responsive."
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            max_tokens: 12000,
            temperature: 0.2
        }),
    });

    if (!res.ok) {
        const err = await res.text();
        let errorData = {};

        try {
            errorData = JSON.parse(err);
        } catch {
            errorData = {};
        }

        const errorCode = errorData?.error?.code;
        const errorMessage = errorData?.error?.message || "";

        if (
            errorCode === 402 &&
            errorMessage.includes("in_flight_budget_exhausted")
        ) {
            const error = new Error(
                "AI is busy right now. Please wait 2 minutes and try again."
            );
            error.statusCode = 429;
            throw error;
        }

        if (errorCode === 402) {
            const error = new Error(
                "AI service credits are unavailable. Please check the selected model and account limits."
            );
            error.statusCode = 503;
            throw error;
        }

        if (res.status === 429) {
            const retryAfterSeconds = getRetryAfterSeconds(res.headers);
            const remainingHeader = res.headers.get("x-ratelimit-remaining");
            const freeModelLimitReached =
                remainingHeader !== null &&
                remainingHeader.trim() !== "" &&
                Number(remainingHeader) === 0;
            const errorType = errorData?.error?.metadata?.error_type;
            const providerCode = errorData?.error?.metadata?.provider_code;

            console.warn("OpenRouter rate limit:", JSON.stringify({
                model: process.env.OPENROUTER_MODEL || "google/gemma-4-31b-it:free",
                errorType,
                providerCode,
                freeModelLimitReached,
                retryAfterSeconds
            }));

            const waitMessage = retryAfterSeconds === null
                ? "Please try again later."
                : `Please try again in ${formatWait(retryAfterSeconds)}.`;
            const message = freeModelLimitReached
                ? `Free-model request limit reached. ${waitMessage}`
                : `AI provider is rate-limiting requests. ${waitMessage}`;
            const error = new Error(message);
            error.statusCode = 429;
            throw error;
        }

        console.error("OpenRouter error:", err);

        const error = new Error(
            "Website generation is temporarily unavailable. Please try again later."
        );
        error.statusCode = 503;
        throw error;
    }

    const data = await res.json();
    const choice = data?.choices?.[0];

    console.log("AI model:", data?.model);
    console.log("AI finish reason:", choice?.finish_reason);
    console.log("AI response length:", choice?.message?.content?.length ?? 0);

    if (!choice?.message?.content) {
        console.error(
            "OpenRouter returned no content:",
            JSON.stringify(data).slice(0, 1500)
        );

        const error = new Error(
            "AI returned an empty response. Please try again."
        );
        error.statusCode = 502;
        throw error;
    }

    if (choice.finish_reason === "length") {
        const error = new Error(
            "AI response was cut off. Please try a shorter website prompt."
        );
        error.statusCode = 502;
        error.code = "AI_RESPONSE_TRUNCATED";
        throw error;
    }

    return choice.message.content;
};

export { generateResponse };
