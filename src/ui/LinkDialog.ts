// File > Link a tablet (on the computer) and Link to a computer (on the tablet): the two devices show each other a
// code, see project/pairing.ts.
import { renderSVG } from 'uqr';
import { DeviceLink, isLinkHash, readAnswerCode, readLinkHash, writeAnswerCode, writeLinkHash } from '../project/pairing';

export type LinkRole = 'computer' | 'tablet';

/** Devices that can reach each other connect within a second or two. */
const CONNECT_MS = 20_000;
const SCAN_WIDTH = 800;
const PREPARING = 'Preparing the code…';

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
  private readonly entry = el('link-entry');
  private readonly answer = el<HTMLTextAreaElement>('link-answer');
  private readonly mainButton = el<HTMLButtonElement>('btn-link-main');
  private link: DeviceLink | null = null;
  private role: LinkRole = 'computer';
  private connectTimer = 0;
  /** Changes when the camera has to stop. */
  private scanTurn = 0;

  constructor(
    closeMenus: () => void,
    private readonly on: { onOpen(role: LinkRole): void; onMessage(text: string): void; onLost(): void },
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
        this.link!.close();
        show(this.modal, false);
      } else if (this.role === 'computer') void this.connect(this.answer.value);
      else void this.open('tablet');
    });
    el('btn-link-camera').addEventListener('click', () => {
      this.say('');
      void this.scan('user', (text) => {
        if (!readAnswerCode(text)) return false;
        void this.connect(text);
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
    const offer = readLinkHash(hash);
    if (!offer) {
      this.say('That code is damaged. Show a new one on the computer and scan it again.');
      return;
    }
    const link = this.newLink();
    if (!link) return;
    this.say(PREPARING);
    try {
      const code = writeAnswerCode(await link.answer(offer));
      if (this.link !== link) return;
      this.say('');
      this.help.textContent = 'Hold this code in front of the computer’s camera, or type it there.';
      this.showQr(code);
      this.code.textContent = code.match(/.{1,4}/g)!.join(' ');
      show(this.code, true);
    } catch (err) {
      this.fail(err);
    }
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
    this.say(PREPARING);
    try {
      const hash = writeLinkHash(await link.offer());
      if (this.link !== link) return;
      this.say('');
      this.help.textContent =
        'On the tablet, open this app, choose Link to a computer in the File menu and scan this code. The tablet then shows a code for this computer.';
      this.showQr(location.href.split('#')[0] + hash);
      show(this.entry, true);
      this.setMain('Connect');
    } catch (err) {
      this.fail(err);
    }
  }

  private start(role: LinkRole): void {
    this.role = role;
    this.link?.close();
    this.link = null;
    this.clear();
  }

  private clear(): void {
    this.scanTurn++;
    window.clearTimeout(this.connectTimer);
    el('link-title').textContent = this.role === 'tablet' ? 'Link to a computer' : 'Link a tablet';
    for (const part of [this.qr, this.video, this.code, this.entry, this.mainButton]) show(part, false);
    this.help.textContent = '';
    this.answer.value = '';
    this.say('');
    show(this.modal, true);
    el('btn-link-close').focus(); // keys must not reach the pieces behind the dialog
  }

  private newLink(): DeviceLink | null {
    if (typeof RTCPeerConnection === 'undefined') {
      this.say('This browser, or the page the app is shown in, does not allow links between devices.');
      return null;
    }
    const link: DeviceLink = new DeviceLink({
      open: () => {
        window.clearTimeout(this.connectTimer);
        show(this.modal, false);
        this.on.onOpen(this.role);
      },
      message: (text) => this.on.onMessage(text),
      lost: () => {
        show(this.modal, false);
        this.on.onLost();
      },
    });
    this.link = link;
    return link;
  }

  private async connect(text: string): Promise<void> {
    const answer = readAnswerCode(text);
    if (!answer) {
      this.say('That code is not complete or has a typing mistake. Compare it with the one on the tablet.');
      return;
    }
    const { link } = this;
    if (!link) return;
    this.scanTurn++;
    this.mainButton.disabled = true;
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
    window.clearTimeout(this.connectTimer);
    this.mainButton.disabled = false;
    this.say('The link could not be set up. Close this and start again on both devices.');
  }

  private say(text: string): void {
    this.status.textContent = text;
  }

  private setMain(label: string): void {
    this.mainButton.textContent = label;
    this.mainButton.disabled = false;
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
