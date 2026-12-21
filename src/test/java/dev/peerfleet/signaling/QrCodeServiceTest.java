package dev.peerfleet.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.Result;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.util.Base64;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

class QrCodeServiceTest {

  private static final String PREFIX = "data:image/png;base64,";

  private final QrCodeService service = new QrCodeService();

  @Test
  void dataUrlDecodesBackToInputText() throws Exception {
    String text = "https://peerfleet.test/?s=abcdefghijkl";

    String dataUrl = service.toDataUrl(text);

    assertThat(dataUrl).startsWith(PREFIX);
    assertThat(decode(dataUrl)).isEqualTo(text);
  }

  private static String decode(String dataUrl) throws Exception {
    byte[] png = Base64.getDecoder().decode(dataUrl.substring(PREFIX.length()));
    BufferedImage image = ImageIO.read(new ByteArrayInputStream(png));
    BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(new BufferedImageLuminanceSource(image)));
    Result result = new MultiFormatReader().decode(bitmap);
    return result.getText();
  }
}
