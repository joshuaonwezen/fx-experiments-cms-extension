import {Alert, Button, Group, Text} from '@optiaxiom/react';
import {register, type ContentState, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {normalizeKey} from '@shared/experiment';
import type {AudienceOption, ContentRef, FxEvent, StatusResult} from '@shared/types';
import {useCallback, useEffect, useRef, useState} from 'react';

import {call, CallError, errorMessage} from '../common/api';
import {Frame} from '../common/Frame';
import {Code} from '../common/ui';
import {CreatePanel} from './CreatePanel';
import {LinkedPanel} from './LinkedPanel';
import {PersonalizationPanel} from './PersonalizationPanel';
import {SetupForm} from './SetupForm';

function toRef(state: ContentState): ContentRef | null {
  if (!state?.key) return null;
  return {key: state.key, locale: state.locale ?? '', version: state.version, publicUrl: state.publicUrl};
}

function sameRef(a: ContentRef | null, b: ContentRef | null): boolean {
  return a?.key === b?.key && a?.locale === b?.locale && a?.version === b?.version && a?.publicUrl === b?.publicUrl;
}

function errorCode(error: Error): string | null {
  return error instanceof CallError ? error.code : null;
}

// An image or folder isn't a failure, just not something to experiment on.
function alertIntent(error: Error): 'information' | 'warning' | 'danger' {
  const code = errorCode(error);
  if (code === 'unsupported_content') return 'information';
  if (code === 'locale_missing') return 'warning';
  return 'danger';
}

function FxExperiment({context}: {context: ExtensionContext}) {
  const [contentRef, setContentRef] = useState<ContentRef | null>(null);
  const [status, setStatus] = useState<StatusResult | null>(null);
  const [loadError, setLoadError] = useState<CallError | Error | null>(null);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState<FxEvent[] | null>(null);
  const [audiences, setAudiences] = useState<AudienceOption[] | null>(null);
  const [removingOther, setRemovingOther] = useState(false);
  const requestId = useRef(0);
  const eventsRequested = useRef(false);
  const audiencesRequested = useRef(false);

  const refresh = useCallback(
    async (ref: ContentRef, fresh = false) => {
      const id = ++requestId.current;
      setLoading(true);
      try {
        const next = await call(context, 'getStatus', {content: ref}, {fresh});
        if (id !== requestId.current) return;
        setStatus(next);
        setLoadError(null);
      } catch (error) {
        if (id === requestId.current) setLoadError(error as Error);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [context],
  );

  useEffect(() => {
    void context.extension.setReady();
    const apply = (state: ContentState) => {
      const next = toRef(state);
      setContentRef((prev) => (sameRef(prev, next) ? prev : next));
    };
    void context.content.get().then(apply);
    return context.content.subscribe(apply);
  }, [context]);

  // Switching variation in the editor changes the version, so this also re-reads
  // which variation is being edited.
  useEffect(() => {
    if (contentRef) void refresh(contentRef);
    else setStatus(null);
  }, [contentRef, refresh]);

  // The event and audience lists are read once per editor session, when a panel first
  // needs them (loadEvents, loadAudiences), and again on Refresh (onRefresh).
  const fetchEvents = useCallback(
    async (fresh = false) => {
      eventsRequested.current = true;
      try {
        setEvents(await call(context, 'listEvents', {}, {fresh}));
      } catch (error) {
        eventsRequested.current = false;
        setLoadError(error as Error);
      }
    },
    [context],
  );

  const loadEvents = useCallback(async () => {
    if (!eventsRequested.current) await fetchEvents();
  }, [fetchEvents]);

  const fetchAudiences = useCallback(
    async (fresh = false) => {
      audiencesRequested.current = true;
      try {
        setAudiences(await call(context, 'listAudiences', {}, {fresh}));
      } catch {
        // The picker falls back to the audience IDs from the app settings.
        setAudiences([]);
      }
    },
    [context],
  );

  const loadAudiences = useCallback(async () => {
    if (!audiencesRequested.current) await fetchAudiences();
  }, [fetchAudiences]);

  const createEvent = useCallback(
    async (key: string, name: string) => {
      const event = await call(context, 'createEvent', {key, name});
      setEvents((prev) => [...(prev ?? []), event].sort((a, b) => a.name.localeCompare(b.name)));
      return event;
    },
    [context],
  );

  // Refresh, Retry and a settings save read everything again past the backend's caches
  // (FX and CMS reads, 20 s; the datafile, 30 s): the status, and the event and audience
  // lists a panel has loaded. So an audience, event or variation just made in FX or the
  // CMS shows up without reloading the editor. The lists go after the status, so their
  // cache clears don't land in the middle of its reads.
  const onRefresh = useCallback(() => {
    if (!contentRef) return;
    void refresh(contentRef, true).then(() =>
      Promise.all([
        eventsRequested.current ? fetchEvents(true) : null,
        audiencesRequested.current ? fetchAudiences(true) : null,
      ]),
    );
  }, [contentRef, refresh, fetchEvents, fetchAudiences]);

  // A test that just started reaches the site with the next datafile (FX and its CDN
  // cache it for about a minute); check again until it is there, for up to five minutes.
  // The check reads only the datafile; the full status (FX and CMS API calls, which are
  // rate-limited) is read once, when the test is live.
  // What should be live: the experiment's rule, or every personalization rule that is on.
  const runningKeys = status?.rule?.running
    ? [status.rule.ruleKey]
    : (status?.personalization?.deliveries.filter((d) => d.running).map((d) => d.ruleKey) ?? []);
  const waitingForSite = runningKeys.length > 0 && status?.liveOnSite === false;
  const flagKey = status?.link?.flagKey;
  const ruleKeys = runningKeys.join(',');
  const polls = useRef(0);
  const [pollTick, setPollTick] = useState(0);
  useEffect(() => {
    if (!waitingForSite || !flagKey || !ruleKeys) {
      polls.current = 0;
      return undefined;
    }
    if (polls.current >= 15) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      polls.current += 1;
      call(context, 'checkLive', {flagKey, ruleKeys: ruleKeys.split(',')}).then(
        ({live}) => {
          if (cancelled) return;
          if (live) onRefresh();
          else setPollTick((n) => n + 1);
        },
        () => {
          if (!cancelled) setPollTick((n) => n + 1);
        },
      );
    }, 20_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waitingForSite, flagKey, ruleKeys, pollTick, context, onRefresh]);

  const editing = status?.content.currentVariation;
  // Between switching items and the new status arriving, `status` still describes the
  // previous item; hold the panels back so no action mixes the two.
  const current =
    status && contentRef && status.content.key === normalizeKey(contentRef.key) &&
    (!contentRef.locale || status.content.locale === contentRef.locale);

  const subtitle =
    current && status ? (
      editing ? (
        <>
          Editing variation <Code>{editing}</Code>
        </>
      ) : (
        'Editing the original page'
      )
    ) : undefined;
  const refreshButton =
    current && status ? (
      <Button appearance="subtle" disabled={loading} onClick={onRefresh} size="sm">
        Refresh
      </Button>
    ) : undefined;

  if (!contentRef) {
    return (
      <Frame>
        <Text color="fg.secondary">Open a page to set up its experiment.</Text>
      </Frame>
    );
  }

  return (
    <Frame
      actions={refreshButton}
      busy={loading}
      heading={current && status ? status.content.displayName : undefined}
      subtitle={subtitle}
    >
      {loadError && errorCode(loadError) === 'not_configured' && (
        <SetupForm
          context={context}
          onSaved={() => {
            setLoadError(null);
            onRefresh();
          }}
        />
      )}
      {loadError && errorCode(loadError) !== 'not_configured' && (
        <Alert intent={alertIntent(loadError)}>
          <Group flexDirection="column" gap="8">
            <Text fontSize="sm">{errorMessage(loadError)}</Text>
            {errorCode(loadError) !== 'unsupported_content' && (
              <Button onClick={onRefresh} size="sm">
                Retry
              </Button>
            )}
          </Group>
        </Alert>
      )}

      {status && current && !status.link && status.otherProjectLink && (
        <Alert intent="information">
          <Group flexDirection="column" gap="8">
            <Text fontSize="sm">
              This page was linked to <Code>{status.otherProjectLink.flagKey}</Code> in another Feature Experimentation
              project. The app now uses project {status.settings.projectId}, so that experiment isn&apos;t shown here.
            </Text>
            <Button
              loading={removingOther}
              onClick={() => {
                setRemovingOther(true);
                call(context, 'unlink', {content: contentRef, confirmRunning: true})
                  .then(setStatus, (e: unknown) => setLoadError(e as Error))
                  .finally(() => setRemovingOther(false));
              }}
              size="sm"
            >
              Remove it from this page
            </Button>
          </Group>
        </Alert>
      )}

      {status && current &&
        (status.link?.kind === 'personalization' ? (
          <PersonalizationPanel
            audiences={audiences}
            context={context}
            contentRef={contentRef}
            createEvent={createEvent}
            events={events}
            loadAudiences={loadAudiences}
            loadEvents={loadEvents}
            onRefresh={onRefresh}
            onStatus={setStatus}
            status={status}
          />
        ) : status.link ? (
          <LinkedPanel
            audiences={audiences}
            context={context}
            contentRef={contentRef}
            createEvent={createEvent}
            events={events}
            loadAudiences={loadAudiences}
            loadEvents={loadEvents}
            onRefresh={onRefresh}
            onStatus={setStatus}
            status={status}
          />
        ) : (
          <CreatePanel
            audiences={audiences}
            context={context}
            contentRef={contentRef}
            createEvent={createEvent}
            events={events}
            key={`${status.content.key}:${status.content.locale}`}
            loadAudiences={loadAudiences}
            loadEvents={loadEvents}
            onRefresh={onRefresh}
            onStatus={setStatus}
            status={status}
          />
        ))}
    </Frame>
  );
}

register((context) => <FxExperiment context={context} />);
