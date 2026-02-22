#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { load } from "cheerio";
import pLimit from "p-limit";

const BASE_URL = "https://www.ldoceonline.com";
const COMMONS_API =
  "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url&format=json&origin=*";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

const defaultOptions = {
  input: "coca_english_words_only.txt",
  output: path.join("output", "word_entries.json"),
  limit: null,
  offset: 0,
  word: null,
  dedupe: true,
  delayMs: 450,
  retries: 3,
  idiomLimit: 8,
  idiomConcurrency: 2,
  wordConcurrency: 1
};

let nextRequestAt = 0;
let rateLimitedUntil = 0;

function printHelp() {
  console.log(`Usage: npm run scrape -- [options]

Options:
  --word <word>                 Scrape only one word
  --input <path>                Input word list file (default: coca_english_words_only.txt)
  --output <path>               Output JSON path (default: output/word_entries.json)
  --offset <number>             Skip first N words (default: 0)
  --limit <number>              Process at most N words
  --no-dedupe                   Keep duplicate words from input
  --delay-ms <number>           Minimum delay between requests in ms (default: 450)
  --retries <number>            Retry count on request failure (default: 3)
  --idiom-limit <number>        Max idioms per word (default: 8)
  --idiom-concurrency <number>  Concurrent idiom detail fetches (default: 2)
  --word-concurrency <number>   Concurrent word workers (default: 1)
  --help                        Show this help
`);
}

function parseInteger(value, flagName) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid value for ${flagName}: ${value}`);
  }
  return parsed;
}

function parseArgs(argv) {
  const options = { ...defaultOptions };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--word":
        options.word = argv[i + 1];
        i += 1;
        break;
      case "--input":
        options.input = argv[i + 1];
        i += 1;
        break;
      case "--output":
        options.output = argv[i + 1];
        i += 1;
        break;
      case "--offset":
        options.offset = parseInteger(argv[i + 1], "--offset");
        i += 1;
        break;
      case "--limit":
        options.limit = parseInteger(argv[i + 1], "--limit");
        i += 1;
        break;
      case "--delay-ms":
        options.delayMs = parseInteger(argv[i + 1], "--delay-ms");
        i += 1;
        break;
      case "--retries":
        options.retries = parseInteger(argv[i + 1], "--retries");
        i += 1;
        break;
      case "--idiom-limit":
        options.idiomLimit = parseInteger(argv[i + 1], "--idiom-limit");
        i += 1;
        break;
      case "--idiom-concurrency":
        options.idiomConcurrency = Math.max(1, parseInteger(argv[i + 1], "--idiom-concurrency"));
        i += 1;
        break;
      case "--word-concurrency":
        options.wordConcurrency = Math.max(1, parseInteger(argv[i + 1], "--word-concurrency"));
        i += 1;
        break;
      case "--no-dedupe":
        options.dedupe = false;
        break;
      case "--help":
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function throttle(delayMs) {
  const now = Date.now();
  const waitMs = Math.max(0, nextRequestAt - now, rateLimitedUntil - now);
  nextRequestAt = Math.max(nextRequestAt, now) + delayMs;
  if (waitMs > 0) {
    await sleep(waitMs);
  }
}

async function request(url, { delayMs, retries, expectJson = false }) {
  let lastError = null;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    try {
      await throttle(delayMs);
      const response = await fetch(url, {
        method: "GET",
        redirect: "follow",
        headers: {
          "user-agent": USER_AGENT,
          accept: expectJson ? "application/json,text/plain,*/*" : "text/html,application/xhtml+xml,*/*"
        }
      });

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        if (response.status === 429) {
          const retryAfterValue = response.headers.get("retry-after");
          const retryAfterSec = Number.parseInt(retryAfterValue ?? "", 10);
          const cooldownMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? retryAfterSec * 1000
            : Math.min(15000 * attempt, 180000);
          rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + cooldownMs);
        }
        throw new Error(`HTTP ${response.status}`);
      }

      if (expectJson) {
        const body = await response.json();
        return { url: response.url, body };
      }

      const body = await response.text();
      return { url: response.url, body };
    } catch (error) {
      lastError = error;
      if (attempt <= retries) {
        const backoff = 300 * attempt;
        await sleep(backoff);
        continue;
      }
    }
  }
  throw lastError ?? new Error("Unknown request error");
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
}

function absolutize(href) {
  if (!href) {
    return "";
  }
  if (href.startsWith("http://") || href.startsWith("https://")) {
    return href;
  }
  return new URL(href, BASE_URL).toString();
}

function stripExampleText(node, $, removeSelector) {
  if (!node || !node.length) {
    return "";
  }
  const clone = node.clone();
  clone.find(removeSelector).remove();
  return normalizeText(clone.text());
}

function parseJpExample(node, $) {
  if (!node || !node.length) {
    return {
      english: "",
      japanese: "",
      combined: ""
    };
  }

  const japanese = normalizeText(node.find(".EXATRAN").first().text());
  const english = stripExampleText(node, $, ".EXATRAN");
  const combined = english && japanese ? `${english} / ${japanese}` : english || japanese || "";

  return {
    english,
    japanese,
    combined
  };
}

function extractExampleAudioMap($) {
  const audioMap = new Map();

  $(".EXAMPLE").each((_, element) => {
    const exampleNode = $(element);
    const text = stripExampleText(exampleNode, $, ".speaker");
    const key = normalizeKey(text);
    if (!key) {
      return;
    }

    const audio = normalizeText(
      exampleNode.find(".speaker.exafile, .speaker").first().attr("data-src-mp3") ?? ""
    );
    if (audio && !audioMap.has(key)) {
      audioMap.set(key, audio);
    }
  });

  return audioMap;
}

function findNearestExampleInJapaneseTranslation(translationNode, $) {
  const directExample = translationNode.find(".EXA").first();
  if (directExample.length) {
    return directExample;
  }

  const nearestSense = translationNode.closest(".Sense");
  if (nearestSense.length) {
    const senseExample = nearestSense.find(".EXA").first();
    if (senseExample.length) {
      return senseExample;
    }
  }

  return $();
}

function collectMeanings(jp$, en$, englishAudioMap) {
  const meanings = [];
  const seen = new Set();

  jp$(".Translation").each((_, element) => {
    const translationNode = jp$(element);
    if (translationNode.closest(".Phrases, .Tail, .Wordmap, .Reference").length > 0) {
      return;
    }

    const meaning = normalizeText(
      translationNode.find(".TRAN").first().text() || translationNode.find(".TRANEXPL").first().text()
    );
    if (!meaning) {
      return;
    }

    const exampleNode = findNearestExampleInJapaneseTranslation(translationNode, jp$);
    const jpExample = parseJpExample(exampleNode, jp$);
    const exampleAudio =
      jpExample.english && englishAudioMap.has(normalizeKey(jpExample.english))
        ? englishAudioMap.get(normalizeKey(jpExample.english))
        : "";

    const dedupeKey = normalizeKey(`${meaning}|${jpExample.combined}`);
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);

    meanings.push({
      meaning,
      exampleSentence: jpExample.combined,
      exampleEnglish: jpExample.english,
      exampleAudioUrl: exampleAudio
    });
  });

  if (meanings.length > 0) {
    return meanings;
  }

  en$(".Sense").each((_, element) => {
    const senseNode = en$(element);
    const meaning = normalizeText(senseNode.find(".DEF").first().text());
    if (!meaning) {
      return;
    }

    const exampleNode = senseNode.find(".EXAMPLE").first();
    const exampleSentence = stripExampleText(exampleNode, en$, ".speaker");
    const exampleAudio =
      exampleSentence && englishAudioMap.has(normalizeKey(exampleSentence))
        ? englishAudioMap.get(normalizeKey(exampleSentence))
        : normalizeText(exampleNode.find(".speaker.exafile, .speaker").first().attr("data-src-mp3") ?? "");

    const dedupeKey = normalizeKey(`${meaning}|${exampleSentence}`);
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);

    meanings.push({
      meaning,
      exampleSentence,
      exampleEnglish: exampleSentence,
      exampleAudioUrl: exampleAudio
    });
  });

  return meanings;
}

function collectIdiomLinks(jp$) {
  const idiomLinks = [];
  const seen = new Set();

  jp$(".Phrases a.crossRef").each((_, element) => {
    const linkNode = jp$(element);
    const idiom = normalizeText(linkNode.text());
    const href = absolutize(linkNode.attr("href"));
    if (!idiom || !href) {
      return;
    }

    const key = normalizeKey(idiom);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    idiomLinks.push({ idiom, href });
  });

  return idiomLinks;
}

function findLexuboxForLabel($, label) {
  const target = normalizeKey(label);
  if (!target) {
    return null;
  }

  let partialMatch = null;
  let exactMatch = null;

  $(".Lexubox").each((_, element) => {
    const box = $(element);
    const labelText = normalizeText(box.find(".LEXUNIT, .COMPOUND, .REFHWD").first().text());
    const labelKey = normalizeKey(labelText);
    if (!labelKey) {
      return;
    }

    if (labelKey === target) {
      exactMatch = box;
      return false;
    }

    if (!partialMatch && (labelKey.includes(target) || target.includes(labelKey))) {
      partialMatch = box;
    }
  });

  return exactMatch ?? partialMatch;
}

function parseIdiomFromJapanesePage(jp$, idiomText) {
  const scopedNode = findLexuboxForLabel(jp$, idiomText) ?? jp$.root();
  const idiomMeaning =
    normalizeText(
      scopedNode.find(".TRAN").first().text() || scopedNode.find(".TRANEXPL").first().text()
    ) ||
    normalizeText(jp$(".TRAN").first().text() || jp$(".TRANEXPL").first().text());

  const exampleNode = scopedNode.find(".EXA").first().length
    ? scopedNode.find(".EXA").first()
    : jp$(".EXA").first();
  const example = parseJpExample(exampleNode, jp$);

  return {
    idiomMeaning,
    exampleSentence: example.combined,
    exampleEnglish: example.english
  };
}

function parseIdiomFromEnglishPage(en$, idiomText) {
  const scopedNode = findLexuboxForLabel(en$, idiomText) ?? en$.root();
  const idiomDefinition =
    normalizeText(scopedNode.find(".DEF").first().text()) || normalizeText(en$(".DEF").first().text());

  const exampleNode = scopedNode.find(".EXAMPLE").first().length
    ? scopedNode.find(".EXAMPLE").first()
    : en$(".EXAMPLE").first();
  const exampleSentence = stripExampleText(exampleNode, en$, ".speaker");
  const exampleAudio = normalizeText(
    exampleNode.find(".speaker.exafile, .speaker").first().attr("data-src-mp3") ?? ""
  );
  const exampleAudioMap = extractExampleAudioMap(en$);

  return {
    idiomDefinition,
    exampleSentence,
    exampleAudio,
    exampleAudioMap
  };
}

function extractEnglishSlugFromJapaneseUrl(url, fallbackWord) {
  const match = url?.match(/\/jp\/dictionary\/english-japanese\/([^?#]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return encodeURIComponent(fallbackWord);
}

async function fetchJapaneseEntry(word, options) {
  const searchUrl = `${BASE_URL}/jp/search/english-japanese/direct/?q=${encodeURIComponent(word)}`;
  const directResult = await request(searchUrl, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });

  if (directResult) {
    const direct$ = load(directResult.body);
    if (direct$(".TRAN, .TRANEXPL").length > 0) {
      return directResult;
    }
  }

  const fallbackSearchUrl = `${BASE_URL}/jp/search/english-japanese/?q=${encodeURIComponent(word)}`;
  const searchResult = await request(fallbackSearchUrl, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });

  if (!searchResult) {
    return directResult;
  }

  const search$ = load(searchResult.body);
  const linkCandidates = search$("a[href*='/jp/dictionary/english-japanese/']")
    .map((_, element) => ({
      href: absolutize(search$(element).attr("href")),
      text: normalizeText(search$(element).text())
    }))
    .get()
    .filter((candidate) => candidate.href);

  if (linkCandidates.length === 0) {
    return directResult ?? searchResult;
  }

  const wordKey = normalizeKey(word);
  const slugKey = normalizeKey(word).replace(/\s+/g, "-");
  const exact = linkCandidates.find((candidate) => normalizeKey(candidate.text) === wordKey);
  const bySlug = linkCandidates.find((candidate) => normalizeKey(candidate.href).includes(`/${slugKey}`));
  const picked = exact ?? bySlug ?? linkCandidates[0];

  if (!picked?.href) {
    return directResult ?? searchResult;
  }

  const pickedPage = await request(picked.href, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });

  return pickedPage ?? directResult ?? searchResult;
}

async function fetchEnglishEntryBySlug(slug, options) {
  const englishUrl = `${BASE_URL}/jp/dictionary/${slug}`;
  return request(englishUrl, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });
}

async function getCommonsImageUrl(query, options, imageCache) {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) {
    return "";
  }

  const cacheKey = normalizeKey(normalizedQuery);
  if (imageCache.has(cacheKey)) {
    return imageCache.get(cacheKey);
  }

  const endpoint = `${COMMONS_API}&gsrsearch=${encodeURIComponent(normalizedQuery)}`;
  const response = await request(endpoint, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: true
  });

  let imageUrl = "";
  if (response?.body?.query?.pages) {
    const pages = Object.values(response.body.query.pages);
    const candidateUrls = pages
      .map((page) => normalizeText(page?.imageinfo?.[0]?.url ?? ""))
      .filter(Boolean);

    const preferredImage = candidateUrls.find((url) =>
      /\.(jpe?g|png|webp|gif|svg|tiff?)$/i.test(url.split("?")[0])
    );
    imageUrl = preferredImage ?? "";
  }

  if (!imageUrl && normalizedQuery.includes(" ")) {
    const fallbackWord = normalizedQuery.split(" ").filter(Boolean)[0];
    if (fallbackWord && normalizeKey(fallbackWord) !== cacheKey) {
      imageUrl = await getCommonsImageUrl(fallbackWord, options, imageCache);
    }
  }

  imageCache.set(cacheKey, imageUrl);
  return imageUrl;
}

async function buildIdiomEntry(
  { idiom, href },
  {
    options,
    imageCache,
    wordImageUrl
  }
) {
  const japanesePage = await request(href, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });
  const jp$ = load(japanesePage?.body ?? "");
  const jpParsed = parseIdiomFromJapanesePage(jp$, idiom);

  const englishUrl = href.replace("/jp/dictionary/english-japanese/", "/jp/dictionary/");
  const englishPage = await request(englishUrl, {
    delayMs: options.delayMs,
    retries: options.retries,
    expectJson: false
  });
  const en$ = load(englishPage?.body ?? "");
  const enParsed = parseIdiomFromEnglishPage(en$, idiom);

  let exampleSentence = jpParsed.exampleSentence || enParsed.exampleSentence;
  let exampleAudio = enParsed.exampleAudio;
  if (jpParsed.exampleEnglish) {
    const matchedAudio = enParsed.exampleAudioMap.get(normalizeKey(jpParsed.exampleEnglish));
    if (matchedAudio) {
      exampleAudio = matchedAudio;
    }
  }
  if (!exampleSentence && enParsed.exampleSentence) {
    exampleSentence = enParsed.exampleSentence;
  }

  const idiomMeaning = jpParsed.idiomMeaning || enParsed.idiomDefinition;
  const idiomImageUrl = wordImageUrl || (await getCommonsImageUrl(idiom, options, imageCache));

  return {
    idiom,
    idiomMeaning,
    idiomImageUrl,
    idiomExampleSentence: exampleSentence,
    idiomExampleAudioUrl: exampleAudio
  };
}

async function processWord(word, wordId, options, imageCache) {
  const jpPage = await fetchJapaneseEntry(word, options);
  const jp$ = load(jpPage?.body ?? "");

  const englishSlug = extractEnglishSlugFromJapaneseUrl(jpPage?.url ?? "", word);
  const enPage = await fetchEnglishEntryBySlug(englishSlug, options);
  const en$ = load(enPage?.body ?? "");
  const englishAudioMap = extractExampleAudioMap(en$);

  const pronunciationAudioUrl = normalizeText(
    jp$(".speaker.amefile, .speaker.brefile, .speaker").first().attr("data-src-mp3") ??
      en$(".speaker.amefile, .speaker.brefile, .speaker").first().attr("data-src-mp3") ??
      ""
  );

  const wordImageUrl = await getCommonsImageUrl(word, options, imageCache);
  const collectedMeanings = collectMeanings(jp$, en$, englishAudioMap);
  const meanings = [];

  for (let i = 0; i < collectedMeanings.length; i += 1) {
    const item = collectedMeanings[i];
    const meaningImageUrl =
      wordImageUrl || (await getCommonsImageUrl(`${word} ${item.meaning}`, options, imageCache));
    meanings.push({
      meaning_id: i + 1,
      meaning: item.meaning,
      meaning_image_url: meaningImageUrl,
      example_sentence: item.exampleSentence,
      example_sentence_audio_url: item.exampleAudioUrl
    });
  }

  const idiomLinks = collectIdiomLinks(jp$).slice(0, options.idiomLimit);
  const idiomLimiter = pLimit(options.idiomConcurrency);
  const idiomResults = await Promise.all(
    idiomLinks.map((idiomLink) =>
      idiomLimiter(async () =>
        buildIdiomEntry(idiomLink, {
          options,
          imageCache,
          wordImageUrl
        })
      )
    )
  );

  const idioms = idiomResults.map((item, index) => ({
    idiom_id: index + 1,
    idiom: item.idiom,
    idiom_meaning: item.idiomMeaning,
    idiom_image_url: item.idiomImageUrl,
    idiom_example_sentence: item.idiomExampleSentence,
    idiom_example_sentence_audio_url: item.idiomExampleAudioUrl
  }));

  return {
    word_id: wordId,
    word,
    pronunciation_audio_url: pronunciationAudioUrl,
    meanings,
    idioms
  };
}

function buildWordEntryFromCache(cachedEntry, wordId, word) {
  return {
    ...cachedEntry,
    word_id: wordId,
    word
  };
}

function buildEmptyWordEntry(word, wordId) {
  return {
    word_id: wordId,
    word,
    pronunciation_audio_url: "",
    meanings: [],
    idioms: []
  };
}

async function loadWords(options) {
  if (options.word) {
    return [normalizeText(options.word)].filter(Boolean);
  }

  const content = await readFile(options.input, "utf8");
  let words = content.split(/\r?\n/).map((line) => normalizeText(line)).filter(Boolean);

  if (options.dedupe) {
    const seen = new Set();
    words = words.filter((word) => {
      const key = normalizeKey(word);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  if (options.offset > 0) {
    words = words.slice(options.offset);
  }

  if (Number.isFinite(options.limit)) {
    words = words.slice(0, options.limit);
  }

  return words;
}

function formatItemForArray(item) {
  const formatted = JSON.stringify(item, null, 2);
  return formatted
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
}

async function ensureOutputDirectory(outputPath) {
  const outputDir = path.dirname(outputPath);
  await mkdir(outputDir, { recursive: true });
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  const words = await loadWords(options);
  if (words.length === 0) {
    throw new Error("No words to process.");
  }

  await ensureOutputDirectory(options.output);
  const outputStream = fs.createWriteStream(options.output, { encoding: "utf8" });
  outputStream.write("{\n  \"word_entries\": [\n");

  const imageCache = new Map();
  let isFirst = true;
  let successCount = 0;
  let errorCount = 0;
  let processedCount = 0;
  let writeQueue = Promise.resolve();
  const wordEntryCache = new Map();
  const duplicateWordKeys = new Set();

  if (!options.dedupe) {
    const counts = new Map();
    for (const word of words) {
      const key = normalizeKey(word);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      if (count > 1) {
        duplicateWordKeys.add(key);
      }
    }
  }
  const pendingEntries = new Map();
  let nextWriteIndex = 0;

  function writePayload(text) {
    return new Promise((resolve, reject) => {
      let payload = text;
      if (!isFirst) {
        payload = `,\n${payload}`;
      }
      isFirst = false;
      outputStream.write(payload, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  function queueFlushPending() {
    writeQueue = writeQueue.then(
      async () => {
        while (pendingEntries.has(nextWriteIndex)) {
          const text = pendingEntries.get(nextWriteIndex);
          pendingEntries.delete(nextWriteIndex);
          if (text !== null) {
            await writePayload(text);
          }
          nextWriteIndex += 1;
        }
      }
    );
    return writeQueue;
  }

  const workerLimit = pLimit(options.wordConcurrency);
  const tasks = words.map((word, index) =>
    workerLimit(async () => {
      const wordId = options.offset + index;
      try {
        const cacheKey = normalizeKey(word);
        let wordEntry;
        if (wordEntryCache.has(cacheKey)) {
          wordEntry = buildWordEntryFromCache(wordEntryCache.get(cacheKey), wordId, word);
        } else {
          const fetchedEntry = await processWord(word, wordId, options, imageCache);
          if (duplicateWordKeys.has(cacheKey)) {
            wordEntryCache.set(cacheKey, {
              ...fetchedEntry,
              word_id: 0
            });
          }
          wordEntry = fetchedEntry;
        }
        const wrappedEntry = { word_entry: wordEntry };
        const entryText = formatItemForArray(wrappedEntry);
        pendingEntries.set(index, entryText);
        await queueFlushPending();
        successCount += 1;
      } catch (error) {
        errorCount += 1;
        console.error(`[warn] ${word} failed: ${error.message}`);
        const placeholderEntry = { word_entry: buildEmptyWordEntry(word, wordId) };
        pendingEntries.set(index, formatItemForArray(placeholderEntry));
        await queueFlushPending();
      } finally {
        processedCount += 1;
        if (processedCount % 25 === 0 || processedCount === words.length) {
          console.log(
            `[progress] ${processedCount}/${words.length} success=${successCount} error=${errorCount}`
          );
        }
      }
    })
  );

  await Promise.all(tasks);
  await writeQueue;

  outputStream.write("\n  ]\n}\n");
  outputStream.end();
  await once(outputStream, "finish");

  console.log(`Saved JSON: ${options.output}`);
  console.log(`Done. success=${successCount}, error=${errorCount}`);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
