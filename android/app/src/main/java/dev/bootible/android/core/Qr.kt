package dev.bootible.android.core

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/** A QR code as a square of dark and light cells, with no margin round it. */
class QrCode(val size: Int, private val dark: BooleanArray) {
    operator fun get(x: Int, y: Int): Boolean = dark[y * size + x]
}

/** The light cells a reader needs on every side of a QR code. */
const val QR_QUIET_CELLS = 4

/** The QR code for `text`, at the level that survives a smudged or glossy screen. */
fun qrCode(text: String): QrCode {
    val hints: Map<EncodeHintType, Any> = mapOf(
        EncodeHintType.MARGIN to 0,
        EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
    )
    // Asked for at 0 by 0, the writer answers at one cell per module.
    val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, hints)
    val size = matrix.width
    val dark = BooleanArray(size * size) { i -> matrix.get(i % size, i / size) }
    return QrCode(size, dark)
}
