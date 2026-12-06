import { catalog, decodeSource, ownerGroups, records, regionNames, searchText, sourceText } from '../data.js';
import { sourceName } from './sources.js';

/**
 * Collect the player-facing names used to search a recipe.
 *
 * @param {object} r - Crafting record from the installed game.
 * @returns {string[]} Searchable ingredients, results, and recipe labels.
 */
function recipeSearchWords(r) {
    return [r.name, r.station, r.module, r.category,
        ...r.ingredients.flatMap((i) => [i.name, ...(i.alternatives || [])]), ...r.results.map((i) => i.name)];
}

const searchIndex = new Map(records.map((r) => [r, searchText([
    ...recipeSearchWords(r), r.id, ...r.ingredients.map((i) => i.id), ...r.results.map((i) => i.id),
].join(' '))]));

let wordsByLength;

/**
 * Build and cache the vocabulary for typo recovery, grouped by word length.
 *
 * @returns {Map<number, string[]>} Search words indexed by length.
 */
function spellingWords() {
    if (wordsByLength) {
        return wordsByLength;
    }

    const words = new Set();
    /**
     * Add the searchable words in one label to the spelling vocabulary.
     *
     * @param {string|undefined} value - Text used to build the search index.
     */
    const add = (value) => {
        for (const word of searchText(value || '').match(/[a-z]{4,}/g) || []) {
            words.add(word);
        }
    };

    for (const item of catalog) {
        add(item.name);

        for (const codes of item.sources) {
            if (sourceText[codes[0]] === 'Loot table') {
                continue;
            }

            add(sourceName(decodeSource(codes, item.edition)));
        }
    }

    for (const recipe of records) {
        for (const word of recipeSearchWords(recipe)) {
            add(word);
        }
    }

    for (const tables of Object.values(ownerGroups)) {
        for (const owners of Object.values(tables)) {
            for (const owner of owners) {
                add(sourceName(owner));
            }
        }
    }

    for (const region of regionNames) {
        add(region);
    }

    wordsByLength = new Map();

    for (const word of words) {
        if (!wordsByLength.has(word.length)) {
            wordsByLength.set(word.length, []);
        }

        wordsByLength.get(word.length).push(word);
    }

    return wordsByLength;
}

// Edit distance with adjacent transpositions, as in “boneduts”.
/**
 * Count character edits, including adjacent transpositions.
 *
 * @param {string} term - Normalized search term.
 * @param {string} word - Candidate word from the vocabulary.
 * @returns {number} The distance between the typed word and a candidate.
 */
function spellingDistance(term, word) {
    let previous = Array.from({ length: word.length + 1 }, (_, i) => i);
    let earlier = previous;

    for (let i = 1; i <= term.length; i++) {
        const next = [i];

        for (let j = 1; j <= word.length; j++) {
            const changed = Number(term[i - 1] !== word[j - 1]);

            next[j] = Math.min(previous[j] + 1, next[j - 1] + 1, previous[j - 1] + changed);

            if (i > 1 && j > 1 && term[i - 1] === word[j - 2] && term[i - 2] === word[j - 1]) {
                next[j] = Math.min(next[j], earlier[j - 2] + 1);
            }
        }

        earlier = previous;
        previous = next;
    }

    return previous[word.length];
}

/**
 * Find the nearest usable alternatives for a mistyped search term.
 *
 * @param {string} term - Normalized search term.
 * @returns {RegExp|null} A whole-word matcher, if a close spelling exists.
 */
function closeSpelling(term) {
    if (!/^[a-z]{4,24}$/.test(term)) {
        return null;
    }

    const maximum = term.length >= 7 ? 2 : 1;
    let best = maximum;
    const candidates = new Set();
    const words = spellingWords();

    for (let n = term.length - maximum; n <= term.length + maximum; n++) {
        for (const word of words.get(n) || []) {
            if (word === term) {
                return null;
            }

            const edits = spellingDistance(term, word);

            if (edits > best) {
                continue;
            }

            if (edits < best) {
                best = edits;
                candidates.clear();
            }

            candidates.add(word);
        }
    }

    return candidates.size ? new RegExp(`\\b(?:${[...candidates].join('|')})\\b`) : null;
}

/**
 * Match each query term against the item, its sources, or a single recipe.
 *
 * @param {object[]} groups - Item groups in the current index.
 * @param {string[]} terms - Normalized words in the query.
 * @param {Array<RegExp|null>} [spellings] - Optional alternate-spelling matchers by term.
 * @returns {object[]} Matched groups and the recipes that satisfy their query.
 */
function matchingGroups(groups, terms, spellings = []) {
    // Match short terms as whole words in source and recipe text so "toy" does not match "Toyseller".
    const matchers = terms.map((term, i) => {
        const word = /^[a-z]{1,3}$/.test(term) ? new RegExp(`\\b${term}\\b`) : null;

        return (str) => (word ? word.test(str) : str.includes(term)) || Boolean(spellings[i]?.test(str));
    });
    const phrase = terms.join(' ');
    const matches = [];

    for (const group of groups) {
        const nameMatches = terms.map((term, i) => group.nameText.includes(term) || Boolean(spellings[i]?.test(group.nameText)));
        const missing = matchers.filter((has, i) => !nameMatches[i] && !has(group.itemText) && !group.routeTexts.some(has));
        const recipes = missing.length ? group.recipes.filter((r) => missing.every((has) => has(searchIndex.get(r)))) : group.recipes;

        if (!missing.length || recipes.length) {
            let nameRank = 3;

            if (group.nameText === phrase) {
                nameRank = 0;
            } else if (group.nameText.startsWith(phrase)) {
                nameRank = 1;
            } else if (nameMatches.every(Boolean)) {
                nameRank = 2;
            }

            matches.push({ group, recipes, nameRank });
        }
    }

    return matches;
}

export { closeSpelling, matchingGroups };
