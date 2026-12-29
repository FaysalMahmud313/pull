import { IconX } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ActionResult, AppStatus, SettingChange, SwitchName } from '../../shared/api';
import { APP_NAME } from '../../shared/config';
import { MAX_SIMULTANEOUS } from '../../shared/limits';

interface Props {
  status: AppStatus;
  onClose(): void;
  onChange(change: SettingChange): void;
  onChooseFolder(): Promise<ActionResult>;
  onClearHistory(): Promise<void>;
  onUpdateVideoTool(): void;
  onRestoreVideoTool(): void;
  onCopyExtensionFolder(): Promise<void>;
  onShowLicences(): void;
}

function Switch({ name, label, hint, status, onChange }: {
  name: SwitchName;
  label: string;
  hint?: string;
  status: AppStatus;
  onChange(change: SettingChange): void;
}) {
  const id = useId();
  return (
    <div className="setting">
      <div>
        <label htmlFor={id}>{label}</label>
        {hint && <p id={`${id}-hint`}>{hint}</p>}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-describedby={hint ? `${id}-hint` : undefined}
        checked={status.settings[name]}
        onChange={(event) => onChange({ name, value: event.target.checked })}
      />
    </div>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3>{title}</h3>
    {children}
  </section>
);

export function SettingsDialog(props: Props) {
  const { status, onChange } = props;
  const { settings, videoTool } = status;
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState('');
  const [cleared, setCleared] = useState(false);
  const [copied, setCopied] = useState(false);
  const simultaneous = useId();
  const shared = { status, onChange };

  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog ref={dialog} className="settings" aria-label="Settings" onClose={props.onClose}>
      <div className="settings-head">
        <h2>Settings</h2>
        <button type="button" className="icon-button" aria-label="Close settings" title="Close" onClick={() => dialog.current?.close()}>
          <IconX size={18} stroke={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="settings-body">
        <Group title="Saving">
          <div className="setting">
            <div>
              <span>Save folder</span>
              <p className="path">{settings.folder}</p>
              {status.notices.map((notice) => (
                <p key={notice} className="error">
                  {notice}
                </p>
              ))}
              <p role="alert" className="error">
                {problem}
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              onClick={() => void props.onChooseFolder().then((result) => setProblem(result.ok ? '' : result.message))}
            >
              Change
            </button>
          </div>
          <Switch {...shared} name="subfolders" label="Sort into folders" hint="Videos, Music, Documents, Archives and Other." />
        </Group>
        <Group title="Downloading">
          <div className="setting">
            <label htmlFor={simultaneous}>Downloads at once</label>
            <select
              id={simultaneous}
              value={settings.simultaneous}
              onChange={(event) => onChange({ name: 'simultaneous', value: Number(event.target.value) })}
            >
              {Array.from({ length: MAX_SIMULTANEOUS }, (_, k) => (
                <option key={k + 1}>{k + 1}</option>
              ))}
            </select>
          </div>
          <Switch
            {...shared}
            name="clipboard"
            label="Offer copied links"
            hint={`While this is on, ${APP_NAME} looks for web links you copy. It ignores and never stores anything else.`}
          />
          <Switch {...shared} name="notifications" label="Notify me when a download ends" />
          <Switch {...shared} name="tray" label="Keep running when I close the window" hint="Downloads go on. Use the icon near the clock to open or quit." />
        </Group>
        <Group title="Chrome">
          <Switch
            {...shared}
            name="browser"
            label="Chrome button"
            hint={`Send a page, link or video from Chrome to ${APP_NAME}. You still choose the quality here, and nothing starts by itself.`}
          />
          {settings.browser && (
            <div className="setting">
              <div>
                <span>Add it to Chrome once</span>
                <ol>
                  <li>
                    In Chrome, open <code>chrome://extensions</code> and turn on Developer mode.
                  </li>
                  <li>Copy the folder path here, then choose Load unpacked in Chrome.</li>
                  <li>Paste the path, press Enter, and choose Select folder.</li>
                </ol>
              </div>
              <button type="button" className="secondary" onClick={() => void props.onCopyExtensionFolder().then(() => setCopied(true))}>
                {copied ? 'Copied' : 'Copy folder path'}
              </button>
            </div>
          )}
        </Group>
        <Group title="Privacy">
          <Switch
            {...shared}
            name="history"
            label="Save history"
            hint="The list is stored encrypted on this PC. When this is off, finished downloads are forgotten when you close the app. Unfinished ones are kept so they can continue."
          />
          <div className="setting">
            <div>
              <span>History</span>
              <p>Removes finished and stopped downloads from the list. Your files stay.</p>
            </div>
            <button type="button" className="secondary" onClick={() => void props.onClearHistory().then(() => setCleared(true))}>
              {cleared ? 'Cleared' : 'Clear history'}
            </button>
          </div>
        </Group>
        <Group title="Video tool">
          <div className="setting">
            <div>
              <span>yt-dlp {videoTool.version}</span>
              <p role="status">{videoTool.message || 'Video sites change often, so this tool needs regular updates.'}</p>
            </div>
            <button type="button" className="secondary" aria-disabled={videoTool.busy} onClick={() => !videoTool.busy && props.onUpdateVideoTool()}>
              Check now
            </button>
          </div>
          {videoTool.previous && (
            <div className="setting">
              <div>
                <span>Previous version, {videoTool.previous}</span>
                <p>Use this if videos stopped working after an update.</p>
              </div>
              <button type="button" className="secondary" aria-disabled={videoTool.busy} onClick={() => !videoTool.busy && props.onRestoreVideoTool()}>
                Go back
              </button>
            </div>
          )}
          <Switch {...shared} name="updates" label="Update every day" hint="Contacts github.com. Each update must carry a valid signature from the yt-dlp project." />
        </Group>
        <Group title="About">
          <div className="setting">
            <div>
              <span>
                {APP_NAME} {status.appVersion}
              </span>
              <p>Only download content you have permission to save.</p>
            </div>
            <button type="button" className="secondary" onClick={props.onShowLicences}>
              Licences
            </button>
          </div>
        </Group>
      </div>
    </dialog>
  );
}
