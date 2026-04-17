"use client";

import { FormEvent, useMemo, useState } from "react";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  text: string;
};

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    role: "assistant",
    text: "Ask me about trends, anomalies, or quick health insights from recent tracker telemetry.",
  },
];

export function GeminiChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const canSend = useMemo(() => input.trim().length > 0 && !isSending, [input, isSending]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) {
      return;
    }

    const nextMessages: ChatMessage[] = [...messages, { role: "user", text: trimmed }];
    setMessages(nextMessages);
    setInput("");
    setIsSending(true);
    setLastError(null);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: trimmed,
          history: nextMessages.slice(-8),
        }),
      });

      const payload = (await response.json()) as {
        reply?: string;
        error?: string;
      };

      if (!response.ok || !payload.reply) {
        throw new Error(payload.error ?? `Chat request failed (HTTP ${response.status})`);
      }

      setMessages((current) => [...current, { role: "assistant", text: payload.reply! }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Chat request failed";
      setLastError(message);
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: "I could not reach Gemini right now. Check GEMINI_API_KEY and try again.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-700/70 bg-slate-950/65 p-5 shadow-xl shadow-black/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-medium text-white">Gemini Analyst</h2>
        <span className="rounded-full border border-cyan-400/40 bg-cyan-500/10 px-3 py-1 text-[10px] uppercase tracking-[0.22em] text-cyan-200">
          AI telemetry copilot
        </span>
      </div>

      <div className="mt-4 max-h-[340px] space-y-2 overflow-auto rounded-xl border border-slate-700/70 bg-slate-900/70 p-3">
        {messages.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={`rounded-lg border px-3 py-2 text-sm leading-relaxed ${
              message.role === "user"
                ? "ml-auto max-w-[90%] border-cyan-400/40 bg-cyan-500/10 text-cyan-50"
                : "mr-auto max-w-[90%] border-emerald-400/30 bg-emerald-500/10 text-emerald-50"
            }`}
          >
            {message.text}
          </div>
        ))}
      </div>

      <form onSubmit={onSubmit} className="mt-4 space-y-2">
        <textarea
          className="min-h-[88px] w-full resize-y rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-slate-100 outline-none ring-cyan-300/50 transition focus:ring"
          placeholder="Ask: Is heart rate trending up? Any unusual humidity shift?"
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-400">
            Uses latest telemetry rows from Postgres to ground responses.
          </p>
          <button
            type="submit"
            disabled={!canSend}
            className="rounded-full border border-cyan-300/50 bg-cyan-500/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-100 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSending ? "Thinking" : "Ask Gemini"}
          </button>
        </div>

        {lastError ? <p className="text-xs text-rose-300">{lastError}</p> : null}
      </form>
    </section>
  );
}
