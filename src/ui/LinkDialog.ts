// File > Link a tablet (on the computer) and Link to a computer (on the tablet). The tablet scans the computer's code;
// its answer comes back through the pairing server, or as a second code when there is no server or it cannot be reached.
// See project/pairing.ts and project/letterbox.ts.
import { renderSVG } from 'uqr';
import { hasPairingServer, leaveNote, newSecret, takeNote, wakeServer } from '../project/letterbox';
import {
  decodeEndpoint,
  DeviceLink,
  encodeEndpoint,
  isLinkHash,
  readAnswerCode,
  readLinkHash,
  writeAnswerCode,
  writeLinkHash,
  type Endpoint,
} from '../project/pairing';

export type LinkRole = 'computer' | 'tablet';

/** Devices that can reach each other connect within a second or two. */
const CONNECT_MS = 20_000;
const SCAN_WIDTH = 800;
const PREPARING = 'Preparing the code…';
const WAKING = 'Waking the pairing server. This can take a minute.';
const ASK_MS = 1000;
/** After a reload or a lost connection, both devices look for each other this long. */
const RESUME_MS = 5 * 60_000;
/** What this window needs to link again after a reload. Gone when the window closes. */
const RESUME_KEY = 'atelier-3d-link';
const OFFER = 'offer';

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (element: HTMLElement, shown: boolean) => {
  element.hidden = !shown;
};

export class LinkDialog {
  private readonly modal = el('link-modal');
  private readonly help = el('link-help');
  private readonly status = el('link-status');
  private readonly qr = el('link-qr');
  private readonly video = el<HTMLVideoElement>('link-video');
  private readonly code = el('link-code');
  private readonly entry = el<HTMLDetailsElement>('link-entry');
  private readonly answer = el<HTMLTextAreaElement>('link-answer');
  private readonly mainButton = el<HTMLButtonElement>('btn-link-main');
  private link: DeviceLink | null = null;
  private role: LinkRole = 'computer';
  private connectTimer = 0;
  /** Changes when the camera has to stop. */
  private scanTurn = 0;
  /** Known to both devices if they can use the pairing server. */
  private secret: string | null = null;
  /** Changes when this device has to stop looking for the other one. */
  private resumeTurn = 0;

  constructor(
    closeMenus: () => void,
    private readonly on: { onOpen(role: LinkRole, again: boolean): void; onMessage(text: string): void; onLost(resuming: boolean): void },
  ) {
    el('mi-link-tablet').addEventListener('click', () => {
      closeMenus();
      void this.open('computer');
    });
    el('mi-link-computer').addEventListener('click', () => {
      closeMenus();
      void this.open('tablet');
    });
    el('btn-link-close').addEventListener('click', () => show(this.modal, false));
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) show(this.modal, false);
    });
    this.mainButton.addEventListener('click', () => {
      if (this.linkedAs) {
        this.link!.unlink();
        sessionStorage.removeItem(RESUME_KEY);
        show(this.modal, false);
        this.on.onLost(false);
      } else void this.open('tablet');
    });
    el('btn-link-connect').addEventListener('click', () => this.connectCode(this.answer.value));
    el('btn-link-camera').addEventListener('click', () => {
      this.say('');
      void this.scan('user', (text) => {
        if (!readAnswerCode(text)) return false;
        this.connectCode(text);
        return true;
      });
    });
  }

  /** What this device is in the open link, or null without one. */
  get linkedAs(): LinkRole | null {
    return this.link?.isOpen ? this.role : null;
  }

  send(text: string): void {
    this.link?.send(text);
  }

  /** The tablet read the computer's code, with the scanner here or with its own camera app. */
  async answerHash(hash: string): Promise<void> {
    this.start('tablet');
    const read = readLinkHash(hash);
    if (!read) {
      this.say('That code is damaged. Show a new one on the computer and scan it again.');
      return;
    }
    const link = this.newLink();
    if (!link) return;
    this.secret = hasPairingServer ? read.secret : null;
    this.say('Connecting…');
    try {
      const answer = await link.answer(decodeEndpoint(read.offer)!);
      if (this.link !== link) return;
      if (this.secret) {
        const left = leaveNote(this.secret, read.offer, encodeEndpoint(answer)).then(() => new Promise<never>(() => {}));
        void this.showWaking(link);
        await Promise.race([wait(CONNECT_MS), left]).catch((err) => console.error('Pairing server:', err));
        if (this.link !== link || link.isOpen || this.modal.hidden) return;
      }
      if (this.status.textContent !== WAKING) this.say('');
      this.help.textContent = `${this.secret ? 'The computer has not answered yet. You can wait, or link with this code: on the computer, open Use the tablet’s code instead, then hold' : 'Hold'} the code in front of the computer’s camera, or type it there.`;
      const code = writeAnswerCode(answer);
      this.showQr(code);
      this.code.textContent = code.match(/.{1,4}/g)!.join(' ');
      show(this.code, true);
    } catch (err) {
      this.fail(err);
    }
  }

  /** After a reload: link again with the device this window was linked with. */
  resumeAfterReload(): void {
    const [role, secret] = (sessionStorage.getItem(RESUME_KEY) ?? '').split(' ');
    if (!hasPairingServer || !secret || (role !== 'tablet' && role !== 'computer')) return;
    this.role = role;
    this.secret = secret;
    void this.resume();
  }

  /** The computer leaves new offers at the pairing server and the tablet answers them, until one leads to a link. */
  private async resume(): Promise<void> {
    const turn = ++this.resumeTurn;
    const secret = this.secret!;
    const wanted = () => turn === this.resumeTurn && !this.link?.isOpen;
    const end = Date.now() + RESUME_MS;
    while (wanted() && Date.now() < end) {
      try {
        if (this.role === 'tablet') {
          const offer = await takeNote(secret, OFFER);
          const endpoint = offer && decodeEndpoint(offer);
          if (endpoint && wanted()) {
            const answer = await this.newLink(true)!.answer(endpoint);
            await leaveNote(secret, offer, encodeEndpoint(answer));
          }
        } else {
          const link = this.newLink(true)!;
          const offer = encodeEndpoint(await link.offer());
          if (!wanted()) return;
          await leaveNote(secret, OFFER, offer);
          const answer = await this.waitForAnswer(offer, () => wanted() && Date.now() < end);
          if (answer) {
            await link.accept(answer);
            for (const giveUp = Date.now() + CONNECT_MS; wanted() && Date.now() < giveUp; ) await wait(ASK_MS);
          }
        }
      } catch (err) {
        console.error('Linking again:', err); // often the network, which may come back
      }
      await wait(ASK_MS);
    }
    if (!wanted()) return;
    this.link?.close();
    sessionStorage.removeItem(RESUME_KEY);
    this.on.onLost(false);
  }

  /** On the computer: ask the pairing server for the tablet's answer to this offer. */
  private async waitForAnswer(offer: string, wanted: () => boolean): Promise<Endpoint | null> {
    while (wanted()) {
      const note = await takeNote(this.secret!, offer);
      if (note) return decodeEndpoint(note);
      await wait(ASK_MS);
    }
    return null;
  }

  private async open(role: LinkRole): Promise<void> {
    if (this.linkedAs) {
      this.clear();
      this.help.textContent =
        this.role === 'tablet' ? 'Linked. The computer follows the pattern that is open here.' : 'Linked. The tab of the tablet’s pattern follows the tablet.';
      this.setMain('Unlink');
      return;
    }
    this.start(role);
    if (hasPairingServer) wakeServer().catch(() => {}); // the link asks again and reports it
    if (role === 'tablet') {
      this.help.textContent = 'On the computer, open this app and choose Link a tablet in the File menu. Point the camera at the code it shows.';
      await this.scan('environment', (text) => {
        const hash = text.slice(text.indexOf('#'));
        if (!isLinkHash(hash)) return false;
        void this.answerHash(hash);
        return true;
      });
      return;
    }
    const link = this.newLink();
    if (!link) return;
    this.secret = hasPairingServer ? newSecret() : null;
    this.say(PREPARING);
    try {
      const offer = encodeEndpoint(await link.offer());
      if (this.link !== link) return;
      this.say('');
      this.help.textContent =
        'On the tablet, open this app, choose Link to a computer in the File menu and scan this code.' +
        (this.secret ? '' : ' The tablet then shows a code for this computer.');
      this.showQr(location.href.split('#')[0] + writeLinkHash(offer, this.secret));
      show(this.entry, true);
      this.entry.open = !this.secret;
      if (this.secret) {
        void this.showWaking(link);
        void this.connectThroughServer(link, offer);
      }
    } catch (err) {
      this.fail(err);
    }
  }

  /** Says so if the pairing server does not answer at once. */
  private async showWaking(link: DeviceLink): Promise<void> {
    const timer = window.setTimeout(() => {
      if (this.link === link && !this.connectTimer) this.say(WAKING);
    }, 1500);
    await wakeServer().catch(() => {});
    window.clearTimeout(timer);
    if (this.link === link && this.status.textContent === WAKING) this.say('');
  }

  private async connectThroughServer(link: DeviceLink, offer: string): Promise<void> {
    try {
      const answer = await this.waitForAnswer(offer, () => this.link === link && !link.isOpen && !this.modal.hidden);
      if (answer && this.link === link) await this.connect(answer);
    } catch (err) {
      console.error('Pairing server:', err);
      if (this.link !== link || this.modal.hidden || this.connectTimer) return;
      this.say('The pairing server cannot be reached. The tablet shows a code after a while: use that one.');
      this.entry.open = true;
    }
  }

  private start(role: LinkRole): void {
    this.role = role;
    this.resumeTurn++;
    this.link?.close();
    this.link = null;
    this.clear();
  }

  private clear(): void {
    this.scanTurn++;
    this.stopTimer();
    el('link-title').textContent = this.role === 'tablet' ? 'Link to a computer' : 'Link a tablet';
    for (const part of [this.qr, this.video, this.code, this.entry, this.mainButton]) show(part, false);
    this.help.textContent = '';
    this.answer.value = '';
    this.say('');
    show(this.modal, true);
    el('btn-link-close').focus(); // keys must not reach the pieces behind the dialog
  }

  private newLink(again = false): DeviceLink | null {
    if (typeof RTCPeerConnection === 'undefined') {
      this.say('This browser, or the page the app is shown in, does not allow links between devices.');
      return null;
    }
    this.link?.close();
    const link = new DeviceLink({
      open: () => {
        this.stopTimer();
        show(this.modal, false);
        if (this.secret) sessionStorage.setItem(RESUME_KEY, `${this.role} ${this.secret}`);
        this.on.onOpen(this.role, again);
      },
      message: (text) => this.on.onMessage(text),
      lost: (onPurpose) => {
        show(this.modal, false);
        if (onPurpose) sessionStorage.removeItem(RESUME_KEY);
        const resuming = !onPurpose && this.secret !== null;
        this.on.onLost(resuming);
        if (resuming) void this.resume();
      },
    });
    this.link = link;
    return link;
  }

  private connectCode(text: string): void {
    const answer = readAnswerCode(text);
    if (answer) void this.connect(answer);
    else this.say('That code is not complete or has a typing mistake. Compare it with the one on the tablet.');
  }

  private async connect(answer: Endpoint): Promise<void> {
    const { link } = this;
    if (!link || this.connectTimer) return;
    this.scanTurn++;
    this.say('Connecting…');
    this.connectTimer = window.setTimeout(async () => {
      // The browser cannot use a code twice.
      if (this.modal.hidden) {
        link.close();
        return;
      }
      await this.open('computer');
      this.say(
        'The devices could not reach each other. Both must be in the same network, and some guest networks keep devices apart. On a Mac, the browser also needs to be allowed under System Settings > Privacy & Security > Local Network. To try again, scan the new code.',
      );
    }, CONNECT_MS);
    try {
      await link.accept(answer);
    } catch (err) {
      this.fail(err);
    }
  }

  private fail(err: unknown): void {
    console.error('Link:', err);
    this.stopTimer();
    this.say('The link could not be set up. Close this and start again on both devices.');
  }

  private stopTimer(): void {
    window.clearTimeout(this.connectTimer);
    this.connectTimer = 0;
  }

  private say(text: string): void {
    this.status.textContent = text;
  }

  private setMain(label: string): void {
    this.mainButton.textContent = label;
    show(this.mainButton, true);
  }

  private showQr(text: string): void {
    this.qr.innerHTML = renderSVG(text, { ecc: 'L', border: 4 });
    show(this.qr, true);
  }

  /** Shows the camera until `accept` takes a code or the dialog closes. */
  private async scan(facingMode: 'user' | 'environment', accept: (text: string) => boolean): Promise<void> {
    const turn = ++this.scanTurn;
    const wanted = () => turn === this.scanTurn && !this.modal.hidden;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode, width: { ideal: 1280 } } });
      const { default: jsQR } = await import('jsqr');
      if (!wanted()) return;
      this.video.srcObject = stream;
      this.video.classList.toggle('mirrored', facingMode === 'user');
      show(this.video, true);
      await this.video.play();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      while (wanted()) {
        const scale = Math.min(1, SCAN_WIDTH / this.video.videoWidth);
        canvas.width = Math.round(this.video.videoWidth * scale);
        canvas.height = Math.round(this.video.videoHeight * scale);
        context.drawImage(this.video, 0, 0, canvas.width, canvas.height);
        const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
        if (found && accept(found.data)) return;
        await new Promise((resolve) => window.setTimeout(resolve, 100));
      }
    } catch (err) {
      if (!wanted()) return;
      console.error('Camera:', err);
      if (this.role === 'computer') this.say('The camera could not be used. Type the code instead.');
      else {
        this.say('The camera could not be used. Allow it for this page and try again, or scan the code with the tablet’s camera app.');
        this.setMain('Try again');
      }
    } finally {
      for (const track of stream?.getTracks() ?? []) track.stop();
      if (turn === this.scanTurn) {
        this.video.srcObject = null;
        show(this.video, false);
      }
    }
  }
}
