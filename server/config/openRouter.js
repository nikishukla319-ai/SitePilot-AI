
const geminiUrl =
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

const generateResponse = async (prompt) => {
    if (!process.env.GEMINI_API_KEY) {
        const error = new Error(
            "Gemini API key is missing in server environment variables."
        );
        error.statusCode = 500;
        throw error;
    }

    const res = await fetch(geminiUrl, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${process.env.GEMINI_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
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
            max_tokens: 60000,
            temperature: 0.2
        }),
    });

    if (!res.ok) {
        const err = await res.text();
        console.error("Gemini error:", res.status, err);

        if (res.status === 429) {
            const error = new Error(
                "AI request limit reached. Please wait a minute and try again."
            );
            error.statusCode = 429;
            throw error;
        }

        if (res.status === 400 || res.status === 401 || res.status === 403) {
            const error = new Error(
                "Gemini API key or model is invalid. Please check server settings."
            );
            error.statusCode = 503;
            throw error;
        }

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
            "Gemini returned no content:",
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