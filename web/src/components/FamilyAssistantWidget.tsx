import React, { useMemo, useRef, useState } from 'react';
import { answerFamilyQuestion, getSuggestedQuestions } from '@shared/familyAssistant';
import { useTree } from '../context/TreeContext.tsx';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  suggestions?: string[];
}

export function FamilyAssistantWidget() {
  const { activeTree, people, relationships, events, stories, sources, isOnline } = useTree();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      text: 'Hello! I am your private **Family History Assistant**. Ask me how people are related, when or where someone was born, who their children or siblings are, or about any generation — I answer instantly, even **offline**!',
    },
  ]);
  const endRef = useRef<HTMLDivElement | null>(null);

  const starterSuggestions = useMemo(() => getSuggestedQuestions(people), [people]);

  if (!activeTree) return null;

  const ask = (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed) return;

    const reply = answerFamilyQuestion(trimmed, {
      treeName: activeTree.name,
      people,
      relationships,
      events,
      stories,
      sources,
    });

    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, sender: 'user', text: trimmed },
      {
        id: `a_${Date.now() + 1}`,
        sender: 'assistant',
        text: reply.answer,
        suggestions: reply.followUpSuggestions,
      },
    ]);
    setInput('');
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
  };

  // Render simple **bold** markdown safely without dangerouslySetInnerHTML
  const renderFormattedText = (text: string) => {
    return text.split('\n').map((line, li) => (
      <div key={li} style={{ marginBottom: line.trim() === '' ? 6 : 2 }}>
        {line.split(/(\*\*[^*]+\*\*)/g).map((part, pi) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={pi}>{part.slice(2, -2)}</strong>
          ) : (
            <React.Fragment key={pi}>{part}</React.Fragment>
          )
        )}
      </div>
    ));
  };

  return (
    <>
      {/* Floating launcher button (accessible on desktop & mobile) */}
      <button
        type="button"
        className="btn btn-primary"
        aria-label={open ? 'Close Family AI Assistant' : 'Open Family AI Assistant'}
        onClick={() => setOpen((v) => !v)}
        style={{
          position: 'fixed',
          right: 12,
          bottom: 'calc(70px + env(safe-area-inset-bottom, 0px))',
          zIndex: 960,
          borderRadius: 999,
          padding: '8px 14px',
          minHeight: 40,
          boxShadow: '0 6px 20px rgba(27, 67, 50, 0.35)',
        }}
      >
        {open ? '✕' : '✦'} <span className="hide-on-mobile">{open ? 'Close Assistant' : 'Ask Family AI'}</span>
        <span style={{ display: 'inline' }}>{open ? '' : ' AI'}</span>
      </button>

      {open && (
        <section
          role="dialog"
          aria-label="Family History AI Assistant"
          className="card"
          style={{
            position: 'fixed',
            right: 10,
            bottom: 'calc(118px + env(safe-area-inset-bottom, 0px))',
            width: 'min(410px, calc(100vw - 20px))',
            height: 'min(520px, calc(100dvh - 140px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))',
            zIndex: 970,
            display: 'flex',
            flexDirection: 'column',
            padding: 0,
            overflow: 'hidden',
            boxShadow: '0 14px 40px rgba(0,0,0,0.22)',
          }}
        >
          <header
            style={{
              background: 'var(--primary)',
              color: '#fff',
              padding: '12px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div>
              <strong style={{ display: 'block', fontSize: '0.98rem' }}>✦ Family AI Assistant</strong>
              <span style={{ fontSize: '0.76rem', opacity: 0.9 }}>
                {isOnline ? 'Private On-Device · Works Offline' : 'Offline Mode · Answering from local cache'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', borderColor: 'rgba(255,255,255,0.35)' }}
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </header>

          {/* Messages */}
          <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.sender === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: m.sender === 'user' ? 'var(--primary)' : 'var(--surface-alt)',
                  color: m.sender === 'user' ? '#fff' : 'var(--text)',
                  fontSize: '0.9rem',
                  lineHeight: 1.45,
                }}
              >
                {renderFormattedText(m.text)}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                    {m.suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="btn btn-sm"
                        style={{ fontSize: '0.78rem', minHeight: 28, padding: '2px 8px' }}
                        onClick={() => ask(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {messages.length <= 1 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {starterSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="btn btn-sm"
                    style={{ fontSize: '0.8rem' }}
                    onClick={() => ask(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
            style={{
              display: 'flex',
              gap: 6,
              padding: 10,
              borderTop: '1px solid var(--border)',
              background: 'var(--surface)',
            }}
          >
            <input
              className="input"
              aria-label="Ask a question about your family tree"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask how people relate, birth dates, children…"
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Ask
            </button>
          </form>
        </section>
      )}
    </>
  );
}
