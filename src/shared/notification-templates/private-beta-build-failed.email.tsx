import { Body, Container, Head, Heading, Html, Section, Text } from '@react-email/components';
import * as React from 'react';

interface PrivateBetaBuildFailedEmailProps {
  productName: string;
  version: string;
}

// Deliberately says nothing about why. The failure codes behind this are internal
// operational detail — storage keys, release ids, transaction states — and none of it is
// something the Publisher can act on. The action is "try again", so that is all it says.
export const PrivateBetaBuildFailedEmail = ({
  productName,
  version,
}: PrivateBetaBuildFailedEmailProps) => (
  <Html>
    <Head>
      <title>Đóng gói bản dùng thử thất bại</title>
    </Head>
    <Body style={main}>
      <Container style={container}>
        <Text style={tertiary}>Đóng gói thất bại</Text>
        <Heading style={secondary}>{productName}</Heading>
        <Section>
          <Text style={paragraph}>
            Lượt dựng {version} đã qua được bước kiểm workflow nhưng không đóng gói xong.
          </Text>
          <Text style={paragraph}>
            Workflow của bạn không có lỗi gì ở đây. Bấm Build lại trong Studio; nếu vẫn
            hỏng, liên hệ hỗ trợ.
          </Text>
        </Section>
      </Container>
    </Body>
  </Html>
);

export default PrivateBetaBuildFailedEmail;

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
