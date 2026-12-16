import { Body, Container, Head, Heading, Html, Section, Text } from '@react-email/components';
import * as React from 'react';

interface PrivateBetaInvitationEmailProps {
  senderName: string;
  productName: string;
  startsAt: string;
  expiresAt: string;
}

// Carries no download link and no account details: the receiver accepts inside the
// Launcher, authenticated. The review wording is deliberate — a private build is checked
// automatically and has never been through marketplace review.
export const PrivateBetaInvitationEmail = ({
  senderName,
  productName,
  startsAt,
  expiresAt,
}: PrivateBetaInvitationEmailProps) => (
  <Html>
    <Head>
      <title>Lời mời dùng thử</title>
    </Head>
    <Body style={main}>
      <Container style={container}>
        <Text style={tertiary}>Lời mời dùng thử</Text>
        <Heading style={secondary}>{productName}</Heading>
        <Section>
          <Text style={paragraph}>
            {senderName} mời bạn dùng thử bản riêng tư của {productName}.
          </Text>
          <Text style={paragraph}>
            Thời gian truy cập: từ {startsAt} đến {expiresAt}.
          </Text>
          <Text style={paragraph}>
            Mở Launcher và chấp nhận lời mời để tải về. Bản dùng thử được kiểm tự động và
            chưa qua vòng duyệt công khai của sàn.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

export default PrivateBetaInvitationEmail;

const main = {
  backgroundColor: '#ffffff',
  fontFamily: 'HelveticaNeue,Helvetica,Arial,sans-serif',
};

const container = {
  backgroundColor: '#ffffff',
  border: '1px solid #eee',
  borderRadius: '5px',
  boxShadow: '0 5px 10px rgba(20,50,70,.2)',
  marginTop: '20px',
  maxWidth: '480px',
  margin: '0 auto',
  padding: '32px 40px 48px',
};

const tertiary = {
  color: '#0a85ea',
  fontSize: '11px',
  fontWeight: 700,
  letterSpacing: '0',
  lineHeight: '16px',
  margin: '16px 0 8px',
  textTransform: 'uppercase' as const,
};

const secondary = {
  color: '#000',
  fontSize: '20px',
  fontWeight: 600,
  lineHeight: '28px',
  margin: '0 0 16px',
};

const paragraph = {
  color: '#444',
  fontSize: '15px',
  lineHeight: '23px',
  margin: '0 0 12px',
};
