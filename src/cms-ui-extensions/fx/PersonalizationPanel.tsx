import {Alert, Button, Group, Switch, Text} from '@optiaxiom/react';
import {previewUrl} from '@shared/experiment';
import {blockers, readiness} from '@shared/readiness';
import {entryPage} from '@shared/target';
import type {DeliverySummary} from '@shared/types';
import {useEffect, useState} from 'react';

import {AudiencePicker} from '../common/AudiencePicker';
import {OpenLink} from '../common/OpenLink';
import {Chip, Code, count, Icon, type ChipState} from '../common/ui';
import {DeliveryRowFields} from './DeliveryRowFields';
import {ReadinessChecklist} from './ReadinessChecklist';
import type {PanelProps} from './types';
import {useRun} from './useRun';

const AUDIENCE_HINTS = {none: 'Tick who gets this variation.', some: 'Visitors in any ticked audience get it.'};

/** A variation's state in the CMS, as a chip: what its audience actually gets. */
function cmsChip(status: string | undefined): {state: ChipState; label: string} {
  if (status === 'published') return {state: 'good', label: 'Published'};
  if (status === 'draft') return {state: 'warn', label: 'Draft'};
  if (status === undefined) return {state: 'bad', label: 'Missing in the CMS'};
  return {state: 'warn', label: status.charAt(0).toUpperCase() + status.slice(1)};
}

/**
 * A page's personalization: one rule per audience, each always showing one variation.
 * FX checks them top to bottom, and everyone who matches none gets the original page.
 */
export function PersonalizationPanel({context, contentRef, status, audiences, loadAudiences, onStatus}: PanelProps) {
  const {link, personalization} = status;
  const {profile} = status.settings;
  const {busy, error, run, confirmAlert} = useRun(context, onStatus);
  // The rule whose audiences are being edited, and the draft.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const [newRow, setNewRow] = useState<{variation: string; audienceIds: number[]}>({variation: '', audienceIds: []});
  const [startNew, setStartNew] = useState(true);

  useEffect(() => {
    void loadAudiences();
  }, [loadAudiences]);

  if (!link) return null;

  const unlinkButton = (
    <Button appearance="subtle" loading={busy === 'unlink'} onClick={() => void run('unlink', {content: contentRef})} size="sm">
      Unlink from this page
    </Button>
  );

  if (!personalization) {
    return (
      <Group flexDirection="column" gap="8">
        <Alert intent="danger">{status.ruleError ?? 'The linked FX flag is unavailable.'}</Alert>
        <Text color="fg.secondary" fontSize="sm">
          Linked to <Code>{link.flagKey}</Code> ({link.environmentKey}).
        </Text>
        {confirmAlert}
        {error && <Alert intent="danger">{error}</Alert>}
        {unlinkButton}
      </Group>
    );
  }

  const {deliveries} = personalization;
  const on = deliveries.filter((d) => d.running).length;
  const cmsStatus = new Map(status.cmsVariations.map((v) => [v.name, v.status]));
  const invalid = new Set(status.diff.invalid.map((i) => i.name));
  const served = deliveries.map((d) => d.variation);
  const unused = status.cmsVariations.filter((v) => !invalid.has(v.name) && !served.includes(v.name));
  const audienceNames = (ids: number[]) =>
    ids.length === 0 ? 'Every visitor' : ids.map((id) => audiences?.find((a) => a.id === id)?.name ?? `audience ${id}`).join(' or ');

  const items = readiness({
    kind: 'personalization',
    basePublished: status.content.basePublished,
    arms: served.filter(Boolean),
    cmsVariations: status.cmsVariations,
    metricCount: 0,
    content: personalization.content,
    page: entryPage(status.content.target),
    running: status.runningExperiments,
    profile,
  });
  const blocked = blockers(items);
  const problems = items.filter((i) => !i.ok);
  const clashing = items.some((i) => i.key === 'clash' && !i.ok && status.runningExperiments !== null);
  const previewPath = status.content.visitorPaths[0] ?? '';
  const state: {state: ChipState; label: string} =
    on === 0 ? {state: 'neutral', label: 'Off'} : on === deliveries.length ? {state: 'good', label: 'On'} : {state: 'warn', label: 'Partly on'};

  const order = (index: number, by: -1 | 1) => {
    const keys = deliveries.map((d) => d.ruleKey);
    [keys[index], keys[index + by]] = [keys[index + by], keys[index]];
    void run('orderDeliveries', {content: contentRef, ruleKeys: keys}, `order:${deliveries[index].ruleKey}`);
  };
  const toggle = (d: DeliverySummary) =>
    void run(
      'setDeliveryRunning',
      // The checklist above is the confirmation.
      {content: contentRef, ruleKey: d.ruleKey, running: !d.running, confirmConflicts: !d.running && clashing},
      `run:${d.ruleKey}`,
    );
  const openAdd = () => {
    setNewRow({variation: unused[0]?.name ?? '', audienceIds: []});
    setStartNew(true);
    setAdding(true);
  };

  return (
    <Group flexDirection="column" gap="12">
      <div className="ui-card">
        <div className="ui-card-title">
          <Chip icon={on > 0 ? 'play' : 'pause'} label={`Personalization ${state.label.toLowerCase()}`} state={state.state} />
          {on > 0 && status.liveOnSite === true && <Chip label="Live on the site" state="good" />}
          {on > 0 && status.liveOnSite === false && <Chip icon="clock" label="Going live" state="neutral" />}
        </div>
        <span className="ui-faint ui-small">
          Flag <Code>{personalization.flagKey}</Code> · {personalization.environmentKey}
        </span>
        <span style={{fontSize: 13}}>
          {deliveries.length === 0
            ? 'No rules yet: every visitor gets the original page.'
            : `${count(on, 'rule')} of ${deliveries.length} on. Visitors who match none get the original page.`}
        </span>
        {on > 0 && status.liveOnSite === false && (
          <span className="ui-muted ui-small">Going live on the site, usually within a minute.</span>
        )}
        <Group flexWrap="wrap" gap="8">
          {deliveries.length > 0 && (
            <Button
              appearance={on > 0 ? 'default' : 'primary'}
              disabled={on === 0 && blocked.length > 0}
              loading={busy === 'run:all'}
              onClick={() =>
                void run('setDeliveryRunning', {content: contentRef, running: on === 0, confirmConflicts: on === 0 && clashing}, 'run:all')
              }
              size="sm"
            >
              {on > 0 ? 'Turn all off' : clashing ? 'Turn all on anyway' : 'Turn all on'}
            </Button>
          )}
          <OpenLink appearance="subtle" size="sm" url={personalization.flagUrl}>
            Open flag in FX
          </OpenLink>
        </Group>
      </div>

      {personalization.experimentRuleKey && (
        <Alert intent="warning">
          <Text fontSize="sm">
            The experiment rule <Code>{personalization.experimentRuleKey}</Code> on this flag is running. Feature
            Experimentation checks it first, so its visitors skip these rules. Pause it in FX.
          </Text>
        </Alert>
      )}

      {(on === 0 || problems.length > 0) && deliveries.length > 0 && (
        <div className="ui-card">
          <div className="ui-card-title">
            <span>{on > 0 ? 'Needs attention' : 'Before it turns on'}</span>
            {on === 0 && <span className="ui-faint ui-small">{problems.length === 0 ? 'ready' : `${problems.length} to look at`}</span>}
          </div>
          <ReadinessChecklist
            fixing={busy === 'targetPage'}
            items={items}
            onFixTarget={!personalization.contentPerVariation ? () => void run('targetPage', {content: contentRef}) : undefined}
            onlyProblems={on > 0}
          />
        </div>
      )}

      {confirmAlert}

      <div className="ui-card">
        <div className="ui-card-title">
          <span>Who gets what</span>
          <span className="ui-faint ui-small">checked top to bottom</span>
        </div>
        <div>
          {deliveries.map((d, index) => {
            const chip = cmsChip(cmsStatus.get(d.variation));
            const preview =
              d.running && status.liveOnSite && d.variation
                ? previewUrl(contentRef.publicUrl, previewPath, personalization.flagKey, d.variation, profile)
                : null;
            return (
              <div className="ui-item" key={d.ruleKey}>
                <div className="ui-row" style={{minHeight: 24}}>
                  <span className="ui-name" style={{fontWeight: 500}} title={d.name}>
                    {index + 1}. {d.variation || d.name}
                  </span>
                  <Chip label={d.running ? 'On' : 'Off'} state={d.running ? 'good' : 'neutral'} />
                </div>
                <span className="ui-muted ui-small">{audienceNames(d.audienceIds)}</span>
                <div className="ui-row" style={{minHeight: 24}}>
                  <Group alignItems="center" gap="6">
                    <Chip label={chip.label} state={chip.state} />
                    {status.content.currentVariation === d.variation && <span className="ui-tag">editing</span>}
                  </Group>
                  <div className="ui-actions">
                    <Button
                      appearance="subtle"
                      aria-label={`Move ${d.variation || d.name} up`}
                      disabled={index === 0}
                      loading={busy === `order:${d.ruleKey}`}
                      onClick={() => order(index, -1)}
                      size="sm"
                    >
                      <Icon name="up" />
                    </Button>
                    <Button
                      appearance="subtle"
                      aria-label={`Move ${d.variation || d.name} down`}
                      disabled={index === deliveries.length - 1}
                      onClick={() => order(index, 1)}
                      size="sm"
                    >
                      <Icon name="down" />
                    </Button>
                  </div>
                </div>
                <Group flexWrap="wrap" gap="4">
                  <Button loading={busy === `run:${d.ruleKey}`} onClick={() => toggle(d)} size="sm">
                    {d.running ? 'Turn off' : 'Turn on'}
                  </Button>
                  <Button
                    appearance="subtle"
                    onClick={() => {
                      setDraft(d.audienceIds);
                      setEditing(editing === d.ruleKey ? null : d.ruleKey);
                    }}
                    size="sm"
                  >
                    Audiences
                  </Button>
                  {preview && (
                    <OpenLink appearance="subtle" size="sm" url={preview}>
                      Preview
                    </OpenLink>
                  )}
                  <Button
                    appearance="subtle"
                    loading={busy === `remove:${d.ruleKey}`}
                    onClick={() => void run('removeDelivery', {content: contentRef, ruleKey: d.ruleKey}, `remove:${d.ruleKey}`)}
                    size="sm"
                  >
                    Remove
                  </Button>
                </Group>
                {editing === d.ruleKey && (
                  <Group flexDirection="column" gap="8">
                    <AudiencePicker audiences={audiences} hints={AUDIENCE_HINTS} maxHeight={132} onChange={setDraft} selected={draft} />
                    <Group gap="8">
                      <Button
                        appearance="primary"
                        disabled={draft.length === 0}
                        loading={busy === `audiences:${d.ruleKey}`}
                        onClick={() =>
                          void run(
                            'setDeliveryAudiences',
                            {content: contentRef, ruleKey: d.ruleKey, audienceIds: draft},
                            `audiences:${d.ruleKey}`,
                          ).then((saved) => saved && setEditing(null))
                        }
                        size="sm"
                      >
                        Save audiences
                      </Button>
                      <Button appearance="subtle" onClick={() => setEditing(null)} size="sm">
                        Cancel
                      </Button>
                    </Group>
                  </Group>
                )}
              </div>
            );
          })}
          {deliveries.length === 0 && <span className="ui-muted ui-small">Add an audience and the variation it gets.</span>}
          {adding && (
            <div className="ui-item">
              <span className="ui-tag">New rule</span>
              <DeliveryRowFields
                audienceIds={newRow.audienceIds}
                audiences={audiences}
                onChange={setNewRow}
                taken={served}
                variation={newRow.variation}
                variations={status.cmsVariations.filter((v) => !invalid.has(v.name))}
              />
              <Switch checked={startNew} onCheckedChange={setStartNew}>
                Turn it on now
              </Switch>
              <Group gap="8">
                <Button
                  appearance="primary"
                  disabled={!newRow.variation || newRow.audienceIds.length === 0}
                  loading={busy === 'addDelivery'}
                  onClick={() =>
                    void run('addDelivery', {
                      content: contentRef,
                      variation: newRow.variation,
                      audienceIds: newRow.audienceIds,
                      start: startNew,
                      confirmConflicts: startNew && clashing,
                    }).then((added) => added && setAdding(false))
                  }
                  size="sm"
                >
                  Add rule
                </Button>
                <Button appearance="subtle" onClick={() => setAdding(false)} size="sm">
                  Cancel
                </Button>
              </Group>
            </div>
          )}
        </div>
        {!adding && (
          <>
            <div>
              <Button disabled={unused.length === 0} onClick={openAdd} size="sm">
                Add a rule
              </Button>
            </div>
            {unused.length === 0 && (
              <span className="ui-faint ui-small">
                Every variation of this page has a rule. Create another variation in the editor, or tick more audiences
                on a rule above.
              </span>
            )}
          </>
        )}
      </div>

      {error && <Alert intent="danger">{error}</Alert>}
      <Text color="fg.secondary" fontSize="sm">
        A personalization measures nothing. To compare variations, unlink it and run an experiment.
      </Text>
      {unlinkButton}
    </Group>
  );
}
