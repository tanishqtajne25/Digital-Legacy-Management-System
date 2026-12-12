import nodemailer from 'nodemailer';
import { describe, expect, it } from 'vitest';
import { FakeMailSender, type MailSender, NodemailerMailSender } from './mail-sender.js';

function runMailSenderContractTests(
  name: string,
  createSender: () => { sender: MailSender; verifySent: (to: string, subject: string) => void },
): void {
  describe(`MailSender contract: ${name}`, () => {
    it('delivers an email message without throwing', async () => {
      const { sender, verifySent } = createSender();
      await sender.send({
        to: 'recipient@legacy.example',
        subject: 'Verification Notice',
        text: 'Synthetic verification message.',
      });
      verifySent('recipient@legacy.example', 'Verification Notice');
    });
  });
}

runMailSenderContractTests('FakeMailSender', () => {
  const sender = new FakeMailSender();
  return {
    sender,
    verifySent: (to, subject) => {
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]).toMatchObject({ to, subject });
    },
  };
});

runMailSenderContractTests('NodemailerMailSender (stream transport)', () => {
  const messages: string[] = [];
  const transporter = nodemailer.createTransport({
    streamTransport: true,
    newline: 'unix',
    buffer: true,
  });
  const originalSend = transporter.sendMail.bind(transporter);
  transporter.sendMail = async (mailOptions) => {
    const info = await originalSend(mailOptions);
    messages.push((info.message as Buffer).toString('utf8'));
    return info;
  };

  const sender = new NodemailerMailSender(
    {
      host: 'localhost',
      port: 1025,
      user: '',
      pass: '',
      from: 'no-reply@legacy.local',
    },
    transporter,
  );

  return {
    sender,
    verifySent: (to, subject) => {
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(to);
      expect(messages[0]).toContain(subject);
    },
  };
});
