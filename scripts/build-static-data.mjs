import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const SOURCE_DATA_PATH = path.join(ROOT_DIR, "output", "all_word_entries_complete.json");
const TARGET_DATA_DIR = path.join(ROOT_DIR, "public", "data");
const TARGET_DATA_PATH = path.join(TARGET_DATA_DIR, "units.json");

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

async function main() {
  const sourceRaw = await fs.readFile(SOURCE_DATA_PATH, "utf8");
  const source = JSON.parse(sourceRaw);
  const units = [];

  for (const entry of source.word_entries ?? []) {
    const wordEntry = entry?.word_entry;
    if (!wordEntry) {
      continue;
    }

    const baseWord = normalizeText(wordEntry.word) || `word-${wordEntry.word_id}`;
    const wordAudioUrl = normalizeText(wordEntry.pronunciation_audio_url);

    for (const meaning of wordEntry.meanings ?? []) {
      const example = splitExampleSentence(meaning.example_sentence);
      units.push([
        `w${wordEntry.word_id}-m${meaning.meaning_id}`,
        baseWord,
        normalizeText(meaning.meaning),
        normalizeText(meaning.meaning_image_url),
        wordAudioUrl,
        example.ja,
        buildClozeSentence(example.en, baseWord),
        "m"
      ]);
    }

    for (const idiom of wordEntry.idioms ?? []) {
      const idiomText = normalizeText(idiom.idiom) || `${baseWord} (idiom ${idiom.idiom_id})`;
      const example = splitExampleSentence(idiom.idiom_example_sentence);
      units.push([
        `w${wordEntry.word_id}-i${idiom.idiom_id}`,
        idiomText,
        normalizeText(idiom.idiom_meaning),
        normalizeText(idiom.idiom_image_url),
        wordAudioUrl,
        example.ja,
        buildClozeSentence(example.en, idiomText),
        "i"
      ]);
    }
  }

  await fs.mkdir(TARGET_DATA_DIR, { recursive: true });
  const serialized = JSON.stringify(units);
  await fs.writeFile(TARGET_DATA_PATH, serialized);

  console.log(`[build-static-data] units=${units.length}`);
  console.log(`[build-static-data] output=${TARGET_DATA_PATH}`);
  console.log(`[build-static-data] bytes=${Buffer.byteLength(serialized)}`);
}

main().catch((error) => {
  console.error("[build-static-data] failed:", error);
  process.exitCode = 1;
});
