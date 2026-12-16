# Disclaimer

Stemleaf is research and educational software.

- **Not a medical device.** It has not been reviewed, cleared or approved by any regulatory body, and nothing in it
  claims clinical validity, regulatory compliance or conformance with any guideline or standard. The method
  descriptions say what a tile computes, not that using it satisfies a requirement.
- **Not for clinical diagnosis or patient care.** Do not use its output to diagnose, treat, monitor or make decisions
  about any patient. The Classifier and related tiles estimate performance on the samples you give them; a
  cross-validated estimate is not a validation, and a model locked in Stemleaf has not been validated for any clinical
  use.
- **No warranty.** The software is provided as is, without warranty of any kind, and the authors are not liable for
  damages arising from its use. This is stated in full in sections 15 and 16 of the GNU General Public License
  (`LICENSE`).
- **You verify the results.** The numbers come from R and from JavaScript ports checked against it
  (`docs/validation.md` describes how, and what that does and does not show). Defaults and conventions differ between
  statistics packages. Check a result against your own plan, your own data and a second method before you rely on it,
  and read what the tile says it computed.
- **Data.** Do not load protected health information or identifiable patient data into a Stemleaf server you do not
  control. Run it on your own machine, or host it yourself with your own access controls. The authors operate no public
  server and do not host other people's data. A local install writes autosave and export files only to your own
  `Documents/stemleaf` folder. Claude itself sends what you type and what the tools return to
  Anthropic under your own account terms; see "Security and data handling" in the README.
