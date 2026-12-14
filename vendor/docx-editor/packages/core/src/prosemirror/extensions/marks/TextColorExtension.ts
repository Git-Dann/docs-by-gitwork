/*
 * Copyright (c) 2026 Casual Office. All rights reserved.
 */

/**
 * Text Color Mark Extension
 */

import { createMarkExtension } from '../create';
import { setMark, removeMark } from './markUtils';
import { textToStyle } from '../../../utils/formatToStyle';
import type { TextColorAttrs } from '../../schema/marks';
import type { ExtensionContext, ExtensionRuntime } from '../types';

export const TextColorExtension = createMarkExtension({
  name: 'textColor',
  schemaMarkName: 'textColor',
  markSpec: {
    attrs: {
      rgb: { default: null },
      themeColor: { default: null },
      themeTint: { default: null },
      themeShade: { default: null },
      auto: { default: null },
    },
    parseDOM: [
      {
        style: 'color',
        getAttrs: (value) => {
          const colorValue = value as string;
          const hexMatch = colorValue.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})/);
          if (hexMatch) {
            return { rgb: hexMatch[1].toUpperCase() };
          }
          // FOUNDRY (§344): the browser hands parseDOM its normalised value, so an inline
          // `color:#6B52FF` arrives as `rgb(107, 82, 255)`. Without this, colour pasted from any
          // web page (and Press's own Insert → Signature / House blocks) was silently dropped.
          const rgbMatch = colorValue.match(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)/);
          if (rgbMatch) {
            if (rgbMatch[4] !== undefined && Number(rgbMatch[4]) === 0) return false;
            const hex = rgbMatch
              .slice(1, 4)
              .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0'))
              .join('');
            return { rgb: hex.toUpperCase() };
          }
          return false;
        },
      },
    ],
    toDOM(mark) {
      const attrs = mark.attrs as TextColorAttrs;
      const style = textToStyle({ color: attrs });
      const cssString = style.color ? `color: ${style.color}` : '';
      return ['span', { style: cssString }, 0];
    },
  },
  onSchemaReady(ctx: ExtensionContext): ExtensionRuntime {
    return {
      commands: {
        setTextColor: (attrs: TextColorAttrs) => {
          if (!attrs.rgb && !attrs.themeColor && !attrs.auto) {
            return removeMark(ctx.schema.marks.textColor);
          }
          return setMark(ctx.schema.marks.textColor, attrs as Record<string, unknown>);
        },
        clearTextColor: () => removeMark(ctx.schema.marks.textColor),
      },
    };
  },
});
