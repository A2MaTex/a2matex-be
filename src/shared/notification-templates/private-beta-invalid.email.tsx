import { Body, Container, Head, Heading, Html, Section, Text } from '@react-email/components';
import * as React from 'react';

interface Finding {
  code: string;
  message: string;
}

interface PrivateBetaInvalidEmailProps {
  productName: string;
  version: string;
  findings: Finding[];
  omittedCount: number;
}

// Only `code` and `message` are rendered. A finding also carries `details`, a free-form
// object the scanner fills from the workflow itself — exactly the raw data FR-055 keeps out
// of email. Studio shows the full finding to an authenticated Publisher; mail is the weaker
// channel, so it carries the least that still lets someone act.
export const PrivateBetaInvalidEmail = ({
  productName,
  version,
  findings,
  omittedCount,
}: PrivateBetaInvalidEmailProps) => (
  <Html>
    <Head>
      <title>Bản dùng thử không dựng được</title>
    </Head>
    <Body style={main}>
      <Container style={container}>
        <Text style={tertiary}>Bản dùng thử không dựng được</Text>
        <Heading style={secondary}>{productName}</Heading>
        <Section>
          <Text style={paragraph}>
            Lượt dựng {version} dừng lại vì workflow chưa hợp lệ. Dưới đây là các lỗi tìm
            được:
          </Text>
          {findings.map((finding, index) => (
            <Text key={`${finding.code}-${index}`} style={finding_}>
              {finding.code}: {finding.message}
            </Text>
          ))}
          {omittedCount > 0 ? (
            <Text style={paragraph}>và {omittedCount} lỗi khác.</Text>
          ) : null}
          <Text style={paragraph}>
            Mở Studio để xem đầy đủ, sửa workflow rồi bấm Build lại.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

export default PrivateBetaInvalidEmail;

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

const finding_ = {
  color: '#444',
  fontSize: '14px',
  lineHeight: '21px',
  margin: '0 0 6px',
  paddingLeft: '12px',
  borderLeft: '3px solid #eee',
};
