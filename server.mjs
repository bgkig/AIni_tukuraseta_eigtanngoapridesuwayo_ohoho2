import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import express from "express";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_PATH = path.join(__dirname, "output", "all_word_entries_complete.json");
const PUBLIC_DIR = path.join(__dirname, "public");

const QUEST_SIZE = 5;
const QUESTS_PER_STAGE = 3;
const QUESTIONS_PER_UNIT = 5;

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitExampleSentence(combined) {
  const text = normalizeText(combined);
  if (!text) {
    return { en: "", ja: "" };
  }
  const slashIndex = text.indexOf(" / ");
  if (slashIndex === -1) {
    return { en: text, ja: "" };
  }
  return {
    en: normalizeText(text.slice(0, slashIndex)),
    ja: normalizeText(text.slice(slashIndex + 3))
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildClozeSentence(exampleEn, answer) {
  const sentence = normalizeText(exampleEn);
  const target = normalizeText(answer);
  if (!sentence || !target) {
    return "_____";
  }

  const regex = new RegExp(`\\b${escapeRegex(target)}\\b`, "i");
  if (regex.test(sentence)) {
    return sentence.replace(regex, "_____");
  }

  const anyMatchRegex = new RegExp(escapeRegex(target), "i");
  if (anyMatchRegex.test(sentence)) {
    return sentence.replace(anyMatchRegex, "_____");
  }

  return `${sentence} (_____)`;
}

function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleDistinctIndices({
  pool,
  count,
  random,
  excludeIndex,
  excludeValue
}) {
  if (!pool.length || count <= 0) {
    return [];
  }

  const results = [];
  const used = new Set();
  const maxTrials = Math.max(60, pool.length * 2);
  let trials = 0;

  while (results.length < count && trials < maxTrials) {
    trials += 1;
    const candidateIndex = Math.floor(random() * pool.length);
    const candidate = pool[candidateIndex];
    if (candidateIndex === excludeIndex) {
      continue;
    }
    if (used.has(candidateIndex)) {
      continue;
    }
    if (excludeValue && candidate?.value === excludeValue) {
      continue;
    }
    used.add(candidateIndex);
    results.push(candidateIndex);
  }

  return results;
}

function shuffleWithRandom(list, random) {
  const array = [...list];
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

async function loadUnits() {
  const raw = await fs.readFile(DATA_PATH, "utf8");
  const data = JSON.parse(raw);

  const units = [];

  for (const entry of data.word_entries ?? []) {
    const wordEntry = entry?.word_entry;
    if (!wordEntry) {
      continue;
    }

    const baseWord = normalizeText(wordEntry.word) || `word-${wordEntry.word_id}`;
    const wordAudio = normalizeText(wordEntry.pronunciation_audio_url);

    for (const meaning of wordEntry.meanings ?? []) {
      const ja = normalizeText(meaning.meaning) || "（意味未登録）";
      const example = splitExampleSentence(meaning.example_sentence);
      units.push({
        id: `w${wordEntry.word_id}-m${meaning.meaning_id}`,
        sourceKind: "meaning",
        entryWordId: wordEntry.word_id,
        en: baseWord,
        ja,
        imageUrl: normalizeText(meaning.meaning_image_url),
        wordAudioUrl: wordAudio,
        exampleEn: example.en,
        exampleJa: example.ja,
        exampleAudioUrl: normalizeText(meaning.example_sentence_audio_url),
        clozeSentence: buildClozeSentence(example.en, baseWord)
      });
    }

    for (const idiom of wordEntry.idioms ?? []) {
      const idiomText = normalizeText(idiom.idiom) || `${baseWord} (idiom ${idiom.idiom_id})`;
      const idiomMeaning = normalizeText(idiom.idiom_meaning) || "（熟語訳未登録）";
      const example = splitExampleSentence(idiom.idiom_example_sentence);
      units.push({
        id: `w${wordEntry.word_id}-i${idiom.idiom_id}`,
        sourceKind: "idiom",
        entryWordId: wordEntry.word_id,
        en: idiomText,
        ja: idiomMeaning,
        imageUrl: normalizeText(idiom.idiom_image_url),
        wordAudioUrl: wordAudio,
        exampleEn: example.en,
        exampleJa: example.ja,
        exampleAudioUrl: normalizeText(idiom.idiom_example_sentence_audio_url),
        clozeSentence: buildClozeSentence(example.en, idiomText)
      });
    }
  }

  const imageUnitIndexes = [];
  for (let i = 0; i < units.length; i += 1) {
    if (units[i].imageUrl) {
      imageUnitIndexes.push(i);
    }
  }

  const questCount = Math.ceil(units.length / QUEST_SIZE);
  const stageCount = Math.ceil(questCount / QUESTS_PER_STAGE);

  return {
    units,
    imageUnitIndexes,
    questCount,
    stageCount
  };
}

function stageLabel(stageIndex) {
  const value = 78 + stageIndex * 0.2;
  return `高校偏差値 ${value.toFixed(1)}`;
}

function getQuestBounds(questId, total) {
  const start = questId * QUEST_SIZE;
  const end = Math.min(start + QUEST_SIZE, total);
  return { start, end };
}

function buildQuestSummary(model, questId) {
  const { start, end } = getQuestBounds(questId, model.units.length);
  const units = model.units.slice(start, end);
  const stageIndex = Math.floor(questId / QUESTS_PER_STAGE);
  const indexInStage = (questId % QUESTS_PER_STAGE) + 1;

  return {
    questId,
    stageIndex,
    indexInStage,
    stageLabel: stageLabel(stageIndex),
    title: `クエスト${indexInStage}/${QUESTS_PER_STAGE}`,
    totalUnits: units.length,
    units: units.map((unit) => ({
      id: unit.id,
      en: unit.en,
      ja: unit.ja,
      wordAudioUrl: unit.wordAudioUrl,
      sourceKind: unit.sourceKind
    }))
  };
}

function optionsFromUnits(units, key, correctValue, random, fallbackLabel = "選択肢") {
  const pool = units.map((unit, index) => ({ index, value: normalizeText(unit[key]) }));
  const distractorIndexes = sampleDistinctIndices({
    pool,
    count: 3,
    random,
    excludeValue: correctValue
  });

  const rawOptions = distractorIndexes
    .map((idx) => pool[idx].value)
    .filter((value) => value && value !== correctValue);

  const options = [];
  const seen = new Set();
  for (const value of rawOptions) {
    if (seen.has(value)) {
      continue;
    }
    seen.add(value);
    options.push(value);
  }

  while (options.length < 3) {
    options.push(`${fallbackLabel}${options.length + 1}`);
  }

  return shuffleWithRandom([...options, correctValue], random);
}

function buildImageOptions(model, unit, random) {
  const hasImage = Boolean(unit.imageUrl);
  const baseCard = {
    id: unit.id,
    imageUrl: unit.imageUrl || "",
    label: unit.ja
  };

  if (!hasImage) {
    const fallbackChoices = optionsFromUnits(model.units, "ja", unit.ja, random, "画像");
    return fallbackChoices.map((label, index) => ({
      id: index === 0 ? unit.id : `fallback-${index}`,
      imageUrl: "",
      label
    }));
  }

  const pool = model.imageUnitIndexes.map((unitIndex) => ({
    unitIndex,
    value: model.units[unitIndex].id
  }));

  const distractorIndexes = sampleDistinctIndices({
    pool,
    count: 3,
    random,
    excludeValue: unit.id
  });

  const options = distractorIndexes.map((poolIndex) => {
    const candidate = model.units[pool[poolIndex].unitIndex];
    return {
      id: candidate.id,
      imageUrl: candidate.imageUrl || "",
      label: candidate.ja
    };
  });

  return shuffleWithRandom([baseCard, ...options], random);
}

function createQuestionsForQuest(model, questId) {
  const { start, end } = getQuestBounds(questId, model.units.length);
  const questUnits = model.units.slice(start, end);
  const questions = [];

  for (let unitOffset = 0; unitOffset < questUnits.length; unitOffset += 1) {
    const unit = questUnits[unitOffset];
    const unitIndex = start + unitOffset;
    const baseSeed = questId * 100000 + unitOffset * 1000;

    {
      const random = createSeededRandom(baseSeed + 11);
      const options = optionsFromUnits(model.units, "ja", unit.ja, random, "意味");
      questions.push({
        id: `${unit.id}-q1`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "en_ja",
        instruction: "英語の意味に合う日本語を選んでね！",
        promptText: unit.en,
        promptAudioUrl: unit.wordAudioUrl,
        options,
        answer: unit.ja
      });
    }

    {
      const random = createSeededRandom(baseSeed + 22);
      const options = optionsFromUnits(model.units, "en", unit.en, random, "word");
      questions.push({
        id: `${unit.id}-q2`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "ja_en",
        instruction: "日本語の意味に合う英語を選んでね！",
        promptText: unit.ja,
        promptAudioUrl: unit.wordAudioUrl,
        options,
        answer: unit.en
      });
    }

    {
      const random = createSeededRandom(baseSeed + 33);
      questions.push({
        id: `${unit.id}-q3`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "image",
        instruction: "意味に当てはまるイラストを選んでね！",
        promptText: unit.en,
        promptAudioUrl: unit.wordAudioUrl,
        options: buildImageOptions(model, unit, random),
        answer: unit.id
      });
    }

    {
      const clozeSentence = unit.clozeSentence || "_____";
      questions.push({
        id: `${unit.id}-q4`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "typing",
        instruction: "空欄に当てはまる英語を入力してね！",
        promptAudioUrl: unit.wordAudioUrl,
        clozeSentence,
        translation: unit.exampleJa,
        answer: unit.en
      });
    }

    {
      const random = createSeededRandom(baseSeed + 55);
      const options = optionsFromUnits(model.units, "en", unit.en, random, "word");
      questions.push({
        id: `${unit.id}-q5`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "cloze_choice",
        instruction: "空欄に当てはまる単語を選んでね！",
        promptAudioUrl: unit.wordAudioUrl,
        clozeSentence: unit.clozeSentence || "_____",
        translation: unit.exampleJa,
        options,
        answer: unit.en
      });
    }

    // Keep deterministic ordering: 5 formats in fixed sequence for each unit.
    if (unitIndex > Number.MAX_SAFE_INTEGER) {
      break;
    }
  }

  return questions;
}

const model = await loadUnits();

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(PUBLIC_DIR));

app.get("/api/meta", (_req, res) => {
  res.json({
    unitCount: model.units.length,
    questCount: model.questCount,
    stageCount: model.stageCount,
    questSize: QUEST_SIZE,
    stageQuestCount: QUESTS_PER_STAGE,
    questionsPerUnit: QUESTIONS_PER_UNIT
  });
});

app.get("/api/stages/:stageIndex", (req, res) => {
  const stageIndex = Number.parseInt(req.params.stageIndex, 10);
  if (!Number.isFinite(stageIndex) || stageIndex < 0 || stageIndex >= model.stageCount) {
    res.status(404).json({ message: "Stage not found." });
    return;
  }

  const firstQuestId = stageIndex * QUESTS_PER_STAGE;
  const questIds = [];
  for (let i = 0; i < QUESTS_PER_STAGE; i += 1) {
    const questId = firstQuestId + i;
    if (questId < model.questCount) {
      questIds.push(questId);
    }
  }

  res.json({
    stageIndex,
    stageLabel: stageLabel(stageIndex),
    quests: questIds.map((questId) => buildQuestSummary(model, questId))
  });
});

app.get("/api/quests/:questId", (req, res) => {
  const questId = Number.parseInt(req.params.questId, 10);
  if (!Number.isFinite(questId) || questId < 0 || questId >= model.questCount) {
    res.status(404).json({ message: "Quest not found." });
    return;
  }

  res.json(buildQuestSummary(model, questId));
});

app.get("/api/quests/:questId/quiz", (req, res) => {
  const questId = Number.parseInt(req.params.questId, 10);
  if (!Number.isFinite(questId) || questId < 0 || questId >= model.questCount) {
    res.status(404).json({ message: "Quest not found." });
    return;
  }

  const quest = buildQuestSummary(model, questId);
  const questions = createQuestionsForQuest(model, questId);

  res.json({
    quest,
    questions
  });
});

app.use((_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
app.listen(port, () => {
  console.log(`[server] Ready on http://localhost:${port}`);
  console.log(
    `[server] Units=${model.units.length}, Quests=${model.questCount}, Stages=${model.stageCount}`
  );
});
