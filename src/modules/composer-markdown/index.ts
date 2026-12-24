// Public surface for the composer-markdown module.
export {
  COMPOSER_MARKDOWN_EFFECTS,
  mountComposerMarkdown,
  type ComposerRichTextEffect,
} from "./ui/composer-markdown.ts";
export {
  computeInlineWrapToggle,
  computeLinkWrap,
  getMarkdownEffectRanges,
  isEmptyMarkdownBlockMarker,
  markdownEnterAction,
  parseComposerMarkdown,
  type ComposerMarkdownRanges,
  type MarkdownEffectKey,
  type MarkdownEnterAction,
  type TextRange,
  type WrapToggleResult,
} from "./models/markdown-ranges.ts";
