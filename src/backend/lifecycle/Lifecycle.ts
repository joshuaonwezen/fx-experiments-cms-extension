import {
  AuthorizationGrantResult,
  CanUninstallResult,
  Lifecycle as AppLifecycle,
  LifecycleResult,
  LifecycleSettingsResult,
  logger,
  storage,
  SubmittedFormData,
  Request as AppRequest,
} from '@zaiusinc/app-sdk';

import {CmsSettings, FxSettings, readSection} from '../lib/settings';
import {checkCms, checkFx, type SettingProblem} from '../lib/setup';

function text(formData: SubmittedFormData, key: string): string {
  const value = formData[key];
  return typeof value === 'string' ? value.trim() : '';
}

function reject(result: LifecycleSettingsResult, problem: SettingProblem): LifecycleSettingsResult {
  result.addError(problem.field, problem.message);
  return problem.toast ? result.addToast('danger', problem.toast) : result;
}

export class Lifecycle extends AppLifecycle {
  public async onInstall(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onUpgrade(_fromVersion: string): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onFinalizeUpgrade(_fromVersion: string): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onAfterUpgrade(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async canUninstall(): Promise<CanUninstallResult> {
    return {uninstallable: true};
  }

  public async onUninstall(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onSettingsForm(
    section: string,
    action: string,
    formData: SubmittedFormData,
  ): Promise<LifecycleSettingsResult> {
    const result = new LifecycleSettingsResult();
    try {
      if (section === 'fx' && action === 'saveFx') return await this.saveFx(formData, result);
      if (section === 'cms' && action === 'saveCms') return await this.saveCms(formData, result);
    } catch (error) {
      logger.error('Settings save failed', error);
      return result.addToast('danger', 'Could not save settings. Try again.');
    }
    logger.warn('Unsupported section-action combination:', section, action);
    return result;
  }

  private async saveFx(formData: SubmittedFormData, result: LifecycleSettingsResult) {
    const previous = await readSection<FxSettings>('fx');
    const checked = await checkFx(text(formData, 'apiToken'), text(formData, 'sdkKey'), previous);
    if (!checked.ok) return reject(result, checked);

    const {projectId, environmentKey} = checked.value;
    await storage.settings.put('fx', {...checked.value});
    return result.addToast('success', `Saved. Experiments go to project ${projectId}, environment ${environmentKey}.`);
  }

  private async saveCms(formData: SubmittedFormData, result: LifecycleSettingsResult) {
    const previous = await readSection<CmsSettings>('cms');
    const allowDelete = formData.allowDelete === true || formData.allowDelete === 'true';
    const checked = await checkCms(text(formData, 'clientId'), text(formData, 'clientSecret'), allowDelete, previous);
    if (!checked.ok) return reject(result, checked);

    await storage.settings.put('cms', {...checked.value});
    logger.info('CMS settings saved', {allowDelete: checked.value.allowDelete});
    return result.addToast('success', 'CMS API client saved.');
  }

  public async onAuthorizationRequest(
    _section: string,
    _formData: SubmittedFormData,
  ): Promise<LifecycleSettingsResult> {
    return new LifecycleSettingsResult().addToast('danger', 'OAuth is not supported.');
  }

  public async onAuthorizationGrant(_request: AppRequest): Promise<AuthorizationGrantResult> {
    return new AuthorizationGrantResult('').addToast('danger', 'OAuth is not supported.');
  }
}
