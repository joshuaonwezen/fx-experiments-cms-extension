import {Group, Text} from '@optiaxiom/react';
import type {AudienceOption, CmsVariation} from '@shared/types';

import {AudiencePicker} from '../common/AudiencePicker';

const HINTS = {none: 'Tick who gets this variation.', some: 'Visitors in any ticked audience get it.'};

/** One personalization row: the variation, and the audiences that get it. */
export function DeliveryRowFields({
  variations,
  taken,
  variation,
  audienceIds,
  audiences,
  onChange,
}: {
  /** The page's variations a rule can serve. */
  variations: CmsVariation[];
  /** Variations another row already serves: each gets one rule. */
  taken: string[];
  variation: string;
  audienceIds: number[];
  audiences: AudienceOption[] | null;
  onChange: (next: {variation: string; audienceIds: number[]}) => void;
}) {
  return (
    <Group flexDirection="column" gap="8">
      <label style={{display: 'flex', flexDirection: 'column', gap: 4}}>
        <Text fontSize="sm" fontWeight="600">
          Variation
        </Text>
        <select
          className="ui-select"
          onChange={(e) => onChange({variation: e.target.value, audienceIds})}
          style={{flex: 'none'}}
          value={variation}
        >
          {variations.map((v) => (
            <option disabled={taken.includes(v.name)} key={v.name} value={v.name}>
              {v.name}
              {v.status !== 'published' ? ' (not published)' : ''}
            </option>
          ))}
        </select>
      </label>
      <Group flexDirection="column" gap="4">
        <Text fontSize="sm" fontWeight="600">
          Audiences
        </Text>
        <AudiencePicker
          audiences={audiences}
          hints={HINTS}
          maxHeight={132}
          onChange={(ids) => onChange({variation, audienceIds: ids})}
          selected={audienceIds}
        />
      </Group>
    </Group>
  );
}
