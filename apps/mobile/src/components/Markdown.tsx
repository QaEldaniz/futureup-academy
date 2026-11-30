/**
 * Minimal Markdown renderer for lesson descriptions, assignment texts and quiz questions:
 * headings, paragraphs, bullet/numbered lists ("1." on its own line stays with its text),
 * **bold**, *italic*, `code`, fenced code blocks, [links](url) and ![images](https://…).
 * Links open in the in-app browser; images open full screen (pinch-zoom on iOS) on tap.
 */
import * as WebBrowser from 'expo-web-browser';
import { Fragment, type ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { font, radius, space, useTheme } from '@/lib/theme';
import { MdImage } from './MdImage';

type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'li'; marker: string; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'img'; url: string; alt: string };

const HAS_IMG = /!\[[^\]]*\]\([^)\s]+/;
const IMG_RE = /!\[([^\]]*)\]\(<?(\S+?)>?(?:\s+"[^"]*")?\)/g;

/** Splits a line with ![alt](url) into text and image blocks (only http(s) images are shown). */
function splitImages(line: string, out: Block[]) {
  let last = 0;
  for (const m of line.matchAll(IMG_RE)) {
    const at = m.index ?? 0;
    const before = line.slice(last, at).trim();
    if (before) out.push({ kind: 'p', text: before });
    if (/^https?:\/\//i.test(m[2])) out.push({ kind: 'img', url: m[2], alt: m[1].trim() });
    else if (m[1].trim()) out.push({ kind: 'p', text: m[1].trim() });
    last = at + m[0].length;
  }
  const rest = line.slice(last).trim();
  if (rest) out.push({ kind: 'p', text: rest });
}

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ kind: 'p', text: para.join(' ') }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i].trim()); i++) code.push(lines[i]);
      out.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    if (HAS_IMG.test(line)) { flush(); splitImages(line, out); continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); out.push({ kind: 'h', level: h[1].length, text: h[2] }); continue; }
    const li = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
    if (li) { flush(); out.push({ kind: 'li', marker: /\d/.test(li[1]) ? li[1].replace(')', '.') : '•', text: li[2] }); continue; }
    const loneNumber = line.match(/^\s*(\d+[.)])\s*$/);
    if (loneNumber && i + 1 < lines.length && lines[i + 1].trim()) {
      flush(); out.push({ kind: 'li', marker: loneNumber[1].replace(')', '.'), text: lines[++i].trim() }); continue;
    }
    if (!line.trim()) { flush(); continue; }
    para.push(line.trim());
  }
  flush();
  return out;
}

function Inline({ text, color, size }: { text: string; color: string; size: number }) {
  const { c } = useTheme();
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**') || tok.startsWith('__')) parts.push(<Text key={k++} style={{ fontWeight: '700' }}>{tok.slice(2, -2)}</Text>);
    else if (tok.startsWith('`')) parts.push(<Text key={k++} style={{ fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), backgroundColor: c.surfaceAlt }}>{tok.slice(1, -1)}</Text>);
    else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!;
      parts.push(<Text key={k++} style={{ color: c.accent, textDecorationLine: 'underline' }} onPress={() => WebBrowser.openBrowserAsync(lm[2])}>{lm[1]}</Text>);
    } else if (tok.startsWith('http')) {
      parts.push(<Text key={k++} style={{ color: c.accent, textDecorationLine: 'underline' }} onPress={() => WebBrowser.openBrowserAsync(tok)}>{tok}</Text>);
    } else parts.push(<Text key={k++} style={{ fontStyle: 'italic' }}>{tok.slice(1, -1)}</Text>);
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <Text style={{ color, fontSize: size, lineHeight: size * 1.45 }}>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</Text>;
}

export function Markdown({ children, muted }: { children: string | null | undefined; muted?: boolean }) {
  const { c } = useTheme();
  if (!children) return null;
  const color = muted ? c.textMuted : c.text;
  return (
    <View style={{ gap: space.sm }}>
      {parseBlocks(children).map((b, i) => {
        if (b.kind === 'img') return <MdImage key={i} uri={b.url} alt={b.alt} />;
        if (b.kind === 'h') return <Inline key={i} text={`**${b.text}**`} color={c.text} size={b.level <= 2 ? font.lg : font.md} />;
        if (b.kind === 'code') {
          return (
            <View key={i} style={{ backgroundColor: c.surfaceAlt, borderRadius: radius.sm, padding: space.md }}>
              <Text style={{ color: c.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: font.sm }}>{b.text}</Text>
            </View>
          );
        }
        if (b.kind === 'li') {
          return (
            <View key={i} style={{ flexDirection: 'row', gap: space.sm, paddingLeft: space.xs }}>
              <Text style={{ color, fontSize: font.md, minWidth: 18 }}>{b.marker}</Text>
              <View style={{ flex: 1 }}><Inline text={b.text} color={color} size={font.md} /></View>
            </View>
          );
        }
        return <Inline key={i} text={b.text} color={color} size={font.md} />;
      })}
    </View>
  );
}
