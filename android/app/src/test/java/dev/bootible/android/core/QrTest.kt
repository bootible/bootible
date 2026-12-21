package dev.bootible.android.core

import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QrTest {
    private val address = "https://api.bootible.dev/link/0123456789abcdef0123456789abcdef"

    /** The code as the screen draws it: white, the quiet cells, then each cell as a square of pixels. */
    private fun drawn(code: QrCode, cellPx: Int): Pair<Int, IntArray> {
        val side = (code.size + QR_QUIET_CELLS * 2) * cellPx
        val pixels = IntArray(side * side) { i ->
            val x = (i % side) / cellPx - QR_QUIET_CELLS
            val y = (i / side) / cellPx - QR_QUIET_CELLS
            val inside = x in 0 until code.size && y in 0 until code.size
            if (inside && code[x, y]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
        }
        return side to pixels
    }

    @Test
    fun isASquareWithAFinderInThreeCorners() {
        val code = qrCode(address)
        assertTrue("size ${code.size}", code.size in 21..57 && code.size % 4 == 1)
        val last = code.size - 1
        for ((cx, cy) in listOf(0 to 0, last - 6 to 0, 0 to last - 6)) {
            for (i in 0..6) {
                assertTrue(code[cx + i, cy] && code[cx + i, cy + 6] && code[cx, cy + i] && code[cx + 6, cy + i])
            }
            for (i in 1..5) {
                assertFalse(code[cx + i, cy + 1] || code[cx + i, cy + 5] || code[cx + 1, cy + i] || code[cx + 5, cy + i])
            }
            assertTrue(code[cx + 3, cy + 3])
        }
    }

    @Test
    fun readsBackAsTheAddressItWasMadeFrom() {
        val (side, pixels) = drawn(qrCode(address), cellPx = 6)
        val bitmap = BinaryBitmap(HybridBinarizer(RGBLuminanceSource(side, side, pixels)))
        assertEquals(address, QRCodeReader().decode(bitmap).text)
    }

    @Test
    fun anotherAddressIsAnotherCode() {
        val a = qrCode(address)
        val b = qrCode(address.replace("0123", "9999"))
        assertEquals(a.size, b.size)
        assertTrue((0 until a.size).any { y -> (0 until a.size).any { x -> a[x, y] != b[x, y] } })
    }
}
