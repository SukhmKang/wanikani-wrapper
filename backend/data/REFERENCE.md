# Kanji reference sets

The Stats page uses [reference.json](reference.json) to measure coverage.
The file contains public character lists only. The server keeps study data
separate and makes no dictionary requests when someone opens the page.

## Sources and changes

- **Jōyō** uses [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project)
  via [jmdict-simplified](https://github.com/scriptin/jmdict-simplified/releases/tag/3.6.2%2B20261228215504).
  Grades 1–6 contain 80, 160, 200, 202, 193 and 191 characters. Grade 8 in
  KANJIDIC2 supplies the remaining 1,110 secondary-school characters for a
  total of 2,136. Count Unicode code points so that 𠮟 counts once.
- **Frequency** orders characters by the same dictionary's
  [newspaper survey rank](https://www.edrdg.org/kanjidic/kanjidic2_dtdh.html).
  The snapshot contains 2,501 consecutive ranks. Read the first 500 code
  points for the top 500. Rank alone cannot measure the share of a novel
  someone can read.
- **JLPT** uses [Jonathan Waller's Tanos estimates](https://www.tanos.co.uk/jlpt/skills/kanji/)
  ([CC BY](https://www.tanos.co.uk/jlpt/sharing/)) via the `jlpt_new` field
  of [David Gouveia's kanji-data](https://github.com/davidluzgouveia/kanji-data/tree/00fd7079c3890f430759536f91aa5e854ec0ca4f)
  ([MIT notice](kanji-data.LICENSE)). These unofficial groups are disjoint.
  N5 through N1 add 79, 166, 367, 367 and 1,232 characters respectively.
  Combine the groups from N5 through the target level for cumulative totals.

Each grade and JLPT group lists more frequent characters first, followed
by unranked characters in Unicode order. KANJIDIC2 © James William Breen
and the Electronic Dictionary Research and Development Group.
See the [EDRDG licence](https://www.edrdg.org/edrdg/licence.html).
The adapted reference data in `reference.json` is available under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Rebuild

From the repository root, run `.venv/bin/python tools/build_reference.py`.
The script verifies both pinned downloads and checks group sizes, unique
membership and rank continuity before writing the file. Pass
`--kanjidic path/to/kanjidic2-en.json` or `--jlpt path/to/kanji.json` to
use unpacked local inputs instead. To refresh the reference, check the
[latest dictionary release](https://github.com/scriptin/jmdict-simplified/releases/latest)
monthly, rebuild with the new JSON and review any changes. Update the
pinned release and checksum in the script when adopting a new snapshot.
