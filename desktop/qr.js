const QRCode=require('./vendor/QRCode')
const {M}=require('./vendor/QRCode/QRErrorCorrectLevel')
// Binary module rows only. The full URL stays in the main process.
module.exports=function pairMatrix(link){
 const qr=new QRCode(0,M)
 qr.addData(link)
 qr.make()
 return qr.modules.map(row=>row.map(bit=>bit?'1':'0').join(''))
}
