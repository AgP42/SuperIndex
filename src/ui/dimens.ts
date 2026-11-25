// Native-look dimensions (v0.5.0), from SuperStickyNote's src/dimens.ts: dp
// values measured on the Supernote's own screens (1024 dp wide reference),
// scaled by the shortest screen edge. Hairline frames, square rail rows.
import {Dimensions} from 'react-native';

const REF_WIDTH = 1024;

const currentScale = (): number => {
  try {
    const {width, height} = Dimensions.get('window');
    const shortest = Math.min(width, height);
    return shortest > 0 && isFinite(shortest) ? shortest / REF_WIDTH : 1;
  } catch {
    return 1;
  }
};

const k = currentScale();

export const dp = (n: number): number => Math.round(n * k * 10) / 10;

export const T = {
  hair: dp(1.25),
  header: dp(71),
  tap: dp(44),
  fsTitle: dp(24),
  fsBody: dp(19),
};
