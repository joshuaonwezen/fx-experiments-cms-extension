import {Alert, Button, Field, Group, Input, Spinner, Switch, Text} from '@optiaxiom/react';
import type {ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import type {SetupState} from '@shared/types';
import {useEffect, useState} from 'react';

import {call, errorMessage} from '../common/api';

const KEEP = 'Saved. Leave blank to keep it.';

/**
 * The app's settings for this CMS instance, saved from inside the CMS. Each instance has its
 * own install, and OCP's App Directory reaches only one of them, so this is how the others
 * get set up. Secrets never come back from the backend; once one is saved, a change needs it.
 */
export function SetupForm({
  context,
  onSaved,
  onCancel,
}: {
  context: ExtensionContext;
  onSaved: (state: SetupState) => void;
  onCancel?: () => void;
}) {
  const [state, setState] = useState<SetupState | null>(null);
  const [apiToken, setApiToken] = useState('');
  const [sdkKey, setSdkKey] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [allowDelete, setAllowDelete] = useState(false);
  const [currentSecret, setCurrentSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call(context, 'getSetup', {}).then(
      (s) => {
        setState(s);
        setSdkKey(s.sdkKey);
        setClientId(s.clientId);
        setAllowDelete(s.allowDelete);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [context]);

  if (!state) {
    return error ? <Alert intent="danger">{error}</Alert> : <Spinner size="sm" />;
  }

  const locked = state.hasFxToken || state.hasCmsSecret;
  const complete =
    (apiToken.trim() || state.hasFxToken) &&
    sdkKey.trim() &&
    clientId.trim() &&
    (clientSecret.trim() || state.hasCmsSecret) &&
    (!locked || currentSecret.trim());

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await call(context, 'saveSetup', {apiToken, sdkKey, clientId, clientSecret, allowDelete, currentSecret}));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-card" style={{gap: 12}}>
      <div className="ui-card-title">
        <span>{state.configured ? 'Settings for this CMS instance' : 'Set up this CMS instance'}</span>
      </div>
      <Text color="fg.secondary" fontSize="sm">
        {state.configured
          ? `Experiments go to project ${state.projectId}, environment ${state.environmentKey}.`
          : 'Feature Experimentation isn\'t set up on this CMS instance yet.'}{' '}
        These settings apply to this CMS instance only.
      </Text>

      <Text fontSize="sm" fontWeight="600">
        Feature Experimentation
      </Text>
      <Field
        description={state.hasFxToken ? KEEP : 'FX: Profile > API Access. Needs write access to the project\'s flags and events.'}
        label="Personal access token"
        required={!state.hasFxToken}
      >
        <Input autoComplete="off" onChange={(e) => setApiToken(e.target.value)} type="password" value={apiToken} />
      </Field>
      <Field
        description="The SDK key your site decides with (FX: Settings > Environments). The project and environment come from it."
        label="Site SDK key"
        required
      >
        <Input onChange={(e) => setSdkKey(e.target.value)} value={sdkKey} />
      </Field>

      <Text fontSize="sm" fontWeight="600">
        CMS API client
      </Text>
      <Field
        description="This CMS instance's Settings > API Keys. Ending a test publishes and deletes content, so give it write access."
        label="Client ID"
        required
      >
        <Input onChange={(e) => setClientId(e.target.value)} value={clientId} />
      </Field>
      <Field description={state.hasCmsSecret ? KEEP : undefined} label="Client secret" required={!state.hasCmsSecret}>
        <Input autoComplete="off" onChange={(e) => setClientSecret(e.target.value)} type="password" value={clientSecret} />
      </Field>
      <Group flexDirection="column" gap="4">
        <Switch checked={allowDelete} onCheckedChange={setAllowDelete}>
          Let &quot;End experiment&quot; delete CMS variations
        </Switch>
        <Text color="fg.secondary" fontSize="sm">
          Deleting a variation is permanent.
        </Text>
      </Group>

      {locked && (
        <Field
          description="Settings are already saved here. Enter the saved FX token or CMS client secret to change them."
          label="Current FX token or CMS client secret"
          required
        >
          <Input autoComplete="off" onChange={(e) => setCurrentSecret(e.target.value)} type="password" value={currentSecret} />
        </Field>
      )}

      {error && <Alert intent="danger">{error}</Alert>}
      <Group gap="8">
        <Button appearance="primary" disabled={!complete} loading={busy} onClick={() => void submit()}>
          Save
        </Button>
        {onCancel && (
          <Button appearance="subtle" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </Group>
    </div>
  );
}
