import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly pass: string;
  readonly from: string;
}

export class NodemailerMailSender implements MailSender {
  private readonly transporter: Transporter;
  private readonly from: string;

  public constructor(config: SmtpConfig, customTransporter?: Transporter) {
    this.from = config.from;
    this.transporter =
      customTransporter ??
      nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
      });
  }

  public async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
  }
}

export class FakeMailSender implements MailSender {
  public readonly sent: MailMessage[] = [];

  public async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    await Promise.resolve();
  }
}
