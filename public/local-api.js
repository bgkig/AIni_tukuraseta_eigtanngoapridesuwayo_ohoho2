const QUEST_SIZE = 5;
const QUESTS_PER_STAGE = 3;
const QUESTIONS_PER_UNIT = 5;
const STATIC_UNITS_PATH = "./data/units.json";

function normalizeApiText(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildClozeSentence(exampleEn, answer) {
  const sentence = normalizeApiText(exampleEn);
  const target = normalizeApiText(answer);
  if (!sentence || !target) {
    return "_____";
  }

  const wholeWordRegex = new RegExp(`\\b${escapeRegex(target)}\\b`, "i");
  if (wholeWordRegex.test(sentence)) {
    return sentence.replace(wholeWordRegex, "_____");
  }

  const partialRegex = new RegExp(escapeRegex(target), "i");
  if (partialRegex.test(sentence)) {
    return sentence.replace(partialRegex, "_____");
  }

  return `${sentence} (_____)`;
}

function getValueFromRow(row, arrayIndex, objectKey) {
  if (Array.isArray(row)) {
    return row[arrayIndex];
  }
  return row?.[objectKey];
}

function getUnitId(row, fallbackIndex) {
  const value = normalizeApiText(getValueFromRow(row, 0, "id"));
  return value || `u${fallbackIndex}`;
}

function getUnitEn(row) {
  return normalizeApiText(getValueFromRow(row, 1, "en"));
}

function getUnitJa(row) {
  return normalizeApiText(getValueFromRow(row, 2, "ja"));
}

function getUnitImageUrl(row) {
  return normalizeApiText(getValueFromRow(row, 3, "imageUrl"));
}

function getUnitWordAudioUrl(row) {
  return normalizeApiText(getValueFromRow(row, 4, "wordAudioUrl"));
}

function getUnitExampleJa(row) {
  return normalizeApiText(getValueFromRow(row, 5, "exampleJa"));
}

function getUnitClozeSentence(row) {
  return normalizeApiText(getValueFromRow(row, 6, "clozeSentence"));
}

function getUnitSourceKind(row) {
  const value = normalizeApiText(getValueFromRow(row, 7, "sourceKind"));
  return value === "i" || value === "idiom" ? "idiom" : "meaning";
}

function toQuestUnit(row, index) {
  return {
    id: getUnitId(row, index),
    en: getUnitEn(row),
    ja: getUnitJa(row),
    wordAudioUrl: getUnitWordAudioUrl(row),
    sourceKind: getUnitSourceKind(row)
  };
}

function toQuizUnit(row, index) {
  const en = getUnitEn(row);
  const clozeSentence = getUnitClozeSentence(row);
  return {
    id: getUnitId(row, index),
    en,
    ja: getUnitJa(row),
    imageUrl: getUnitImageUrl(row),
    wordAudioUrl: getUnitWordAudioUrl(row),
    exampleJa: getUnitExampleJa(row),
    clozeSentence: clozeSentence || buildClozeSentence("", en)
  };
}

function stageLabelFromIndex(index) {
  const value = 78 + index * 0.2;
  return `Level ${value.toFixed(1)}`;
}

function getQuestBounds(questId, totalUnits) {
  const start = questId * QUEST_SIZE;
  const end = Math.min(start + QUEST_SIZE, totalUnits);
  return { start, end };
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

function shuffleWithRandom(items, random) {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function optionsFromPool(model, key, correctValue, random, fallbackLabel = "option") {
  const correctNormalized = normalizeApiText(correctValue).toLowerCase();
  const options = [];
  const seen = new Set([correctNormalized]);

  const maxTrials = Math.max(200, model.rows.length * 2);
  let trials = 0;

  while (options.length < 3 && trials < maxTrials) {
    trials += 1;
    const unitIndex = Math.floor(random() * model.rows.length);
    const row = model.rows[unitIndex];
    const value = key === "ja" ? getUnitJa(row) : getUnitEn(row);
    const normalized = normalizeApiText(value).toLowerCase();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    options.push(value);
  }

  while (options.length < 3) {
    options.push(`${fallbackLabel}${options.length + 1}`);
  }

  return shuffleWithRandom([...options, correctValue], random);
}

function buildImageOptions(model, unit, random) {
  const baseCard = {
    id: unit.id,
    imageUrl: unit.imageUrl,
    label: unit.ja
  };

  if (!unit.imageUrl || model.imageUnitIndexes.length === 0) {
    const labelOptions = optionsFromPool(model, "ja", unit.ja, random, "choice");
    const normalizedAnswer = normalizeApiText(unit.ja).toLowerCase();
    return labelOptions.map((label, index) => ({
      id:
        normalizeApiText(label).toLowerCase() === normalizedAnswer
          ? unit.id
          : `fallback-image-${unit.id}-${index}`,
      imageUrl: "",
      label
    }));
  }

  const options = [];
  const usedIds = new Set([unit.id]);
  const poolSize = model.imageUnitIndexes.length;
  const maxTrials = Math.max(200, poolSize * 3);
  let trials = 0;

  while (options.length < 3 && trials < maxTrials) {
    trials += 1;
    const poolIndex = Math.floor(random() * poolSize);
    const unitIndex = model.imageUnitIndexes[poolIndex];
    const candidate = toQuizUnit(model.rows[unitIndex], unitIndex);
    if (!candidate.imageUrl || usedIds.has(candidate.id)) {
      continue;
    }
    usedIds.add(candidate.id);
    options.push({
      id: candidate.id,
      imageUrl: candidate.imageUrl,
      label: candidate.ja
    });
  }

  while (options.length < 3) {
    options.push({
      id: `fallback-image-empty-${unit.id}-${options.length}`,
      imageUrl: "",
      label: `choice${options.length + 1}`
    });
  }

  return shuffleWithRandom([baseCard, ...options], random);
}

function buildQuestSummary(model, questId) {
  const { start, end } = getQuestBounds(questId, model.rows.length);
  const stageIndex = Math.floor(questId / QUESTS_PER_STAGE);
  const indexInStage = (questId % QUESTS_PER_STAGE) + 1;
  const units = [];

  for (let i = start; i < end; i += 1) {
    units.push(toQuestUnit(model.rows[i], i));
  }

  return {
    questId,
    stageIndex,
    indexInStage,
    stageLabel: stageLabelFromIndex(stageIndex),
    title: `Quest ${indexInStage}/${QUESTS_PER_STAGE}`,
    totalUnits: units.length,
    units
  };
}

function createQuestionsForQuest(model, questId) {
  const { start, end } = getQuestBounds(questId, model.rows.length);
  const questions = [];

  for (let unitOffset = 0; unitOffset < end - start; unitOffset += 1) {
    const unitIndex = start + unitOffset;
    const unit = toQuizUnit(model.rows[unitIndex], unitIndex);
    const baseSeed = questId * 100000 + unitOffset * 1000;

    {
      const random = createSeededRandom(baseSeed + 11);
      const options = optionsFromPool(model, "ja", unit.ja, random, "choice");
      questions.push({
        id: `${unit.id}-q1`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "en_ja",
        instruction: "Choose the Japanese meaning.",
        promptText: unit.en,
        promptAudioUrl: unit.wordAudioUrl,
        options,
        answer: unit.ja
      });
    }

    {
      const random = createSeededRandom(baseSeed + 22);
      const options = optionsFromPool(model, "en", unit.en, random, "word");
      questions.push({
        id: `${unit.id}-q2`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "ja_en",
        instruction: "Choose the English word.",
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
        instruction: "Choose the matching image.",
        promptText: unit.en,
        promptAudioUrl: unit.wordAudioUrl,
        options: buildImageOptions(model, unit, random),
        answer: unit.id
      });
    }

    {
      questions.push({
        id: `${unit.id}-q4`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "typing",
        instruction: "Type the missing English word.",
        promptAudioUrl: unit.wordAudioUrl,
        clozeSentence: unit.clozeSentence || "_____",
        translation: unit.exampleJa,
        answer: unit.en
      });
    }

    {
      const random = createSeededRandom(baseSeed + 55);
      const options = optionsFromPool(model, "en", unit.en, random, "word");
      questions.push({
        id: `${unit.id}-q5`,
        unitId: unit.id,
        unitEn: unit.en,
        type: "cloze_choice",
        instruction: "Choose the missing English word.",
        promptAudioUrl: unit.wordAudioUrl,
        clozeSentence: unit.clozeSentence || "_____",
        translation: unit.exampleJa,
        options,
        answer: unit.en
      });
    }
  }

  return questions;
}

function createModel(rows) {
  const imageUnitIndexes = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (getUnitImageUrl(rows[i])) {
      imageUnitIndexes.push(i);
    }
  }

  const questCount = Math.ceil(rows.length / QUEST_SIZE);
  const stageCount = Math.ceil(questCount / QUESTS_PER_STAGE);

  return {
    rows,
    imageUnitIndexes,
    questCount,
    stageCount
  };
}

export function createApiClient() {
  let remoteApiAvailable = null;
  let localModelPromise;

  async function getLocalModel() {
    if (!localModelPromise) {
      localModelPromise = (async () => {
        const response = await fetch(STATIC_UNITS_PATH, { cache: "force-cache" });
        if (!response.ok) {
          throw new Error(`Failed to load static data: ${response.status}`);
        }
        const rows = await response.json();
        if (!Array.isArray(rows)) {
          throw new Error("Static data format is invalid.");
        }
        return createModel(rows);
      })();
    }
    return localModelPromise;
  }

  async function localApi(path) {
    const cleanPath = String(path)
      .replace(/^https?:\/\/[^/]+/i, "")
      .split("?")[0];
    const model = await getLocalModel();

    if (cleanPath === "/api/meta") {
      return {
        unitCount: model.rows.length,
        questCount: model.questCount,
        stageCount: model.stageCount,
        questSize: QUEST_SIZE,
        stageQuestCount: QUESTS_PER_STAGE,
        questionsPerUnit: QUESTIONS_PER_UNIT
      };
    }

    const stageMatch = cleanPath.match(/^\/api\/stages\/(\d+)$/);
    if (stageMatch) {
      const stageIndex = Number.parseInt(stageMatch[1], 10);
      if (!Number.isFinite(stageIndex) || stageIndex < 0 || stageIndex >= model.stageCount) {
        throw new Error("Stage not found.");
      }
      const firstQuestId = stageIndex * QUESTS_PER_STAGE;
      const quests = [];
      for (let i = 0; i < QUESTS_PER_STAGE; i += 1) {
        const questId = firstQuestId + i;
        if (questId < model.questCount) {
          quests.push(buildQuestSummary(model, questId));
        }
      }
      return {
        stageIndex,
        stageLabel: stageLabelFromIndex(stageIndex),
        quests
      };
    }

    const questQuizMatch = cleanPath.match(/^\/api\/quests\/(\d+)\/quiz$/);
    if (questQuizMatch) {
      const questId = Number.parseInt(questQuizMatch[1], 10);
      if (!Number.isFinite(questId) || questId < 0 || questId >= model.questCount) {
        throw new Error("Quest not found.");
      }
      return {
        quest: buildQuestSummary(model, questId),
        questions: createQuestionsForQuest(model, questId)
      };
    }

    const questMatch = cleanPath.match(/^\/api\/quests\/(\d+)$/);
    if (questMatch) {
      const questId = Number.parseInt(questMatch[1], 10);
      if (!Number.isFinite(questId) || questId < 0 || questId >= model.questCount) {
        throw new Error("Quest not found.");
      }
      return buildQuestSummary(model, questId);
    }

    throw new Error(`Unknown API path: ${cleanPath}`);
  }

  return async function api(path) {
    if (remoteApiAvailable !== false) {
      try {
        const response = await fetch(path);
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        const isJson = contentType.includes("application/json");

        if (response.ok && isJson) {
          remoteApiAvailable = true;
          return response.json();
        }

        const looksLikeMissingApi =
          (response.status === 404 || response.status === 405) &&
          !isJson &&
          remoteApiAvailable === null;

        if (!looksLikeMissingApi) {
          throw new Error(`API error: ${response.status}`);
        }

        remoteApiAvailable = false;
      } catch (error) {
        if (remoteApiAvailable === true || !(error instanceof TypeError)) {
          throw error;
        }
        remoteApiAvailable = false;
      }
    }

    return localApi(path);
  };
}
