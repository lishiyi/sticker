import { describe, expect, it } from 'vitest';
import { getNextLevelItem } from '../levelNavigation.ts';

interface StubManifestItem {
  id: string;
  name: string;
}

const SAMPLE_MANIFEST: readonly StubManifestItem[] = [
  { id: 'cozy-cafe-01', name: '暖阳街角咖啡馆' },
  { id: 'midnight-bookshop-02', name: '午夜旧书店' },
  { id: 'sunlit-greenhouse-03', name: '阳光玻璃花房' },
];

describe('getNextLevelItem', () => {
  it('returns the second level when on the first level', () => {
    expect(getNextLevelItem(SAMPLE_MANIFEST, 'cozy-cafe-01')).toEqual(
      SAMPLE_MANIFEST[1]
    );
  });

  it('returns the next level when on a middle level', () => {
    expect(getNextLevelItem(SAMPLE_MANIFEST, 'midnight-bookshop-02')).toEqual(
      SAMPLE_MANIFEST[2]
    );
  });

  it('returns null when on the last level', () => {
    expect(
      getNextLevelItem(SAMPLE_MANIFEST, 'sunlit-greenhouse-03')
    ).toBeNull();
  });

  it('returns null when manifest is empty or currentLevelId is unknown', () => {
    expect(getNextLevelItem([], 'cozy-cafe-01')).toBeNull();
    expect(getNextLevelItem([], '__mock__')).toBeNull();
    expect(getNextLevelItem(SAMPLE_MANIFEST, 'unknown-level')).toBeNull();
  });
});
