const STORAGE_KEY = 'lifeTree.v1';

function safeJsonParse(raw, fallback) {
  try {
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function loadLifeTree() {
  const raw = localStorage.getItem(STORAGE_KEY);
  const data = safeJsonParse(raw, null);
  if (!data || typeof data !== 'object') return null;
  return data;
}

export function saveLifeTree(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function newId(prefix = 'id') {
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function defaultSpeciesLibrary() {
  return [
    { id: 'camphor', cn: '香樟', en: 'Camphor', tags: ['常青', '安定', '城市树荫'] },
    { id: 'ginkgo', cn: '银杏', en: 'Ginkgo', tags: ['金色秋日', '记忆', '时间'] },
    { id: 'maple', cn: '枫树', en: 'Maple', tags: ['层次', '温柔热烈'] },
    { id: 'pine', cn: '松', en: 'Pine', tags: ['守护', '清冽', '山风'] },
    { id: 'willow', cn: '柳', en: 'Willow', tags: ['轻拂', '柔软', '水边'] },
    { id: 'magnolia', cn: '玉兰', en: 'Magnolia', tags: ['洁白', '春天', '抬头'] },
    { id: 'olive', cn: '橄榄', en: 'Olive', tags: ['和平', '温暖', '日照'] },
    { id: 'cherry', cn: '樱花', en: 'Cherry', tags: ['短暂', '珍惜', '花雨'] },
    { id: 'oak', cn: '橡树', en: 'Oak', tags: ['坚定', '厚重', '年轮'] },
  ];
}

export function createEmptyTreeProfile({ answers, species }) {
  return {
    version: 1,
    createdAt: nowIso(),
    profile: {
      seedAnswers: answers,
      species,
      name: '我的生命树',
    },
    branches: [],
    fruits: [],
  };
}

export function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

export function fruitEmotionPalette(emotion) {
  if (emotion === 'cool') {
    return {
      aura: 'rgba(127, 179, 201, 0.28)',
      aura2: 'rgba(167, 163, 214, 0.22)',
      solid: '#7fb3c9',
    };
  }
  return {
    aura: 'rgba(242, 178, 95, 0.30)',
    aura2: 'rgba(232, 200, 107, 0.22)',
    solid: '#f2b25f',
  };
}

export function guessEmotion({ text }) {
  const t = (text || '').toLowerCase();
  const coolHints = ['regret', 'miss', 'sad', 'goodbye', 'sorry', '遗憾', '难过', '想念', '告别', '对不起'];
  const warmHints = ['smile', 'laugh', 'sun', 'hike', 'birthday', '开心', '阳光', '拥抱', '温暖', '笑'];
  const coolScore = coolHints.reduce((acc, k) => (t.includes(k) ? acc + 1 : acc), 0);
  const warmScore = warmHints.reduce((acc, k) => (t.includes(k) ? acc + 1 : acc), 0);
  return coolScore > warmScore ? 'cool' : 'warm';
}

export function buildAiDraft({ type, personName, text, fileName }) {
  const base = personName ? `和「${personName}」` : '和 ta';
  const t = (text || '').trim();
  const hint = fileName ? `（${fileName}）` : '';
  const line =
    type === 'photo'
      ? `${base}的一张照片${hint}。`
      : type === 'audio'
        ? `${base}的一段声音${hint}。`
        : `${base}的一段文字。`;

  const extra = t
    ? `我捕捉到的关键词是：${t.slice(0, 32)}${t.length > 32 ? '…' : ''}。`
    : '它像一片轻轻落下的叶子，不急着解释，只先被好好放在这里。';

  const draft = `草稿：${line}\n${extra}\n\n你可以把它改成更像你自己的说法。`;
  const emotion = guessEmotion({ text: `${t} ${fileName || ''}` });
  return { draft, emotion };
}

