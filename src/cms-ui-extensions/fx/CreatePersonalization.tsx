import {Alert, Button, Group, Switch, Text} from '@optiaxiom/react';
import {blockers, readiness} from '@shared/readiness';
import {entryPage} from '@shared/target';
import {useEffect, useRef, useState, type ReactNode} from 'react';

import {call, errorMessage} from '../common/api';
import {Icon} from '../common/ui';
import {DeliveryRowFields} from './DeliveryRowFields';
import {ReadinessChecklist} from './ReadinessChecklist';
import type {PanelProps} from './types';

interface Row {
  id: number;
  variation: string;
  audienceIds: number[];
}

/**
 * "Run personalization": one row per audience and the variation it always gets. Each row
 * becomes a targeted delivery in FX, checked top to bottom.
 */
export function CreatePersonalization({
  context,
  contentRef,
  status,
  audiences,
  loadAudiences,
  onStatus,
  flagKey,
  flagName,
  flagError,
  advanced,
}: PanelProps & {flagKey: string; flagName: string; flagError: string | null; advanced: ReactNode}) {
  const {profile} = status.settings;
  const invalid = new Set(status.diff.invalid.map((i) => i.name));
  const usable = status.cmsVariations.filter((v) => !invalid.has(v.name));

  const nextId = useRef(1);
  const [rows, setRows] = useState<Row[]>(() => (usable[0] ? [{id: 0, variation: usable[0].name, audienceIds: []}] : []));
  const [start, setStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadAudiences();
  }, [loadAudiences]);

  const used = rows.map((r) => r.variation);
  const unused = usable.filter((v) => !used.includes(v.name));
  const items = readiness({
    kind: 'personalization',
    basePublished: status.content.basePublished,
    arms: used,
    cmsVariations: status.cmsVariations,
    metricCount: 0,
    content: status.content.target,
    page: entryPage(status.content.target),
    running: status.runningExperiments,
    profile,
  });
  const blocked = blockers(items);
  const clashing = items.some((i) => i.key === 'clash' && !i.ok && status.runningExperiments !== null);
  const incomplete = rows.some((r) => r.audienceIds.length === 0);
  const canSubmit = !flagError && rows.length > 0 && !incomplete && !busy && !(start && blocked.length);

  const update = (id: number, next: {variation: string; audienceIds: number[]}) =>
    setRows((prev) => prev.map((r) => (r.id === id ? {...r, ...next} : r)));
  const move = (index: number, by: -1 | 1) =>
    setRows((prev) => {
      const next = [...prev];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onStatus(
        await call(context, 'createPersonalization', {
          content: contentRef,
          displayName: status.content.displayName,
          flagKey,
          flagName,
          rows: rows.map(({variation, audienceIds}) => ({variation, audienceIds})),
          start,
          // The checklist above the button is the confirmation.
          confirmConflicts: start && clashing,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (audiences && audiences.length === 0) {
    return (
      <Alert intent="information">
        <Text fontSize="sm">
          A personalization shows a variation to an audience, and this Feature Experimentation project has no
          audiences to pick from. Create one in FX (or save the site&apos;s SDK key in the app settings), then refresh.
        </Text>
      </Alert>
    );
  }

  return (
    <Group flexDirection="column" gap="12">
      <div className="ui-card">
        <div className="ui-card-title">
          <span>1. Who gets which variation</span>
        </div>
        <span className="ui-muted ui-small">
          Checked top to bottom: a visitor gets the first row they match. Everyone else gets the original page.
        </span>
        <div>
          {rows.map((row, index) => (
            <div className="ui-item" key={row.id}>
              <div className="ui-row" style={{minHeight: 24}}>
                <span className="ui-tag">Row {index + 1}</span>
                {rows.length > 1 && (
                  <div className="ui-actions">
                    <Button appearance="subtle" aria-label={`Move row ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)} size="sm">
                      <Icon name="up" />
                    </Button>
                    <Button
                      appearance="subtle"
                      aria-label={`Move row ${index + 1} down`}
                      disabled={index === rows.length - 1}
                      onClick={() => move(index, 1)}
                      size="sm"
                    >
                      <Icon name="down" />
                    </Button>
                    <Button appearance="subtle" onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))} size="sm">
                      Remove
                    </Button>
                  </div>
                )}
              </div>
              <DeliveryRowFields
                audienceIds={row.audienceIds}
                audiences={audiences}
                onChange={(next) => update(row.id, next)}
                taken={used.filter((name) => name !== row.variation)}
                variation={row.variation}
                variations={usable}
              />
            </div>
          ))}
        </div>
        <div>
          <Button
            disabled={unused.length === 0}
            onClick={() => setRows((prev) => [...prev, {id: nextId.current++, variation: unused[0].name, audienceIds: []}])}
            size="sm"
          >
            Add another audience
          </Button>
        </div>
        {unused.length === 0 && (
          <span className="ui-faint ui-small">
            Every variation has a row. Each variation gets one row: tick several audiences to give them the same one.
          </span>
        )}
      </div>

      {advanced}

      <div className="ui-card">
        <div className="ui-card-title">
          <span>Before it turns on</span>
          <span className="ui-faint ui-small">{blocked.length === 0 ? 'ready' : `${blocked.length} to fix`}</span>
        </div>
        <ReadinessChecklist items={items} />
      </div>
      <Switch checked={start} disabled={blocked.length > 0} onCheckedChange={setStart}>
        Turn the personalization on now
      </Switch>

      {error && <Alert intent="danger">{error}</Alert>}
      <Button appearance="primary" disabled={!canSubmit} loading={busy} onClick={() => void submit()}>
        {start && clashing ? 'Create and turn on anyway' : start ? 'Create and turn on' : 'Create personalization'}
      </Button>
      {incomplete && <span className="ui-faint ui-small">Tick at least one audience in every row.</span>}
    </Group>
  );
}
