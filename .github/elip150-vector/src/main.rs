// Temporary: prints ELIP-150 ranged view key addresses as elements-miniscript derives them.
use std::str::FromStr;

use elements_miniscript::elements::secp256k1_zkp::Secp256k1;
use elements_miniscript::elements::AddressParams;
use elements_miniscript::{ConfidentialDescriptor, DescriptorPublicKey};

// ELIP-150 "View Descriptor" test vector keys.
const VIEW: &str = "xprv9s21ZrQH143K28NgQ7bHCF61hy9VzwquBZvpzTwXLsbmQLRJ6iV9k2hUBRt5qzmBaSpeMj5LdcsHaXJvM7iFEivPryRcL8irN7Na9p65UUb";
const XPUB: &str = "xpub69H7F5d8KSRgmmdJg2KhpAK8SR3DjMwAdkxj3ZuxV27CprR9LgpeyGmXUbC6wb7ERfvrnKZjXoUmmDznezpbZb7ap6r1D3tgFxHmwMkQTPH";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn main() {
    let secp = Secp256k1::new();
    let params = &AddressParams::LIQUID;

    // Sanity: the published vector of confidential::tests::descriptor_wildcard.
    let master_xpub = "xpub661MyMwAqRbcEcT9W98HZP2kFzyzQQZkYnrRnrM8uD8kH8kSeFoQHq1x2iihLgC6PXGy5LrjCL66uSNhJ8pwjfx2rMUTLWuRMns2EG9xnjs";
    let d = ConfidentialDescriptor::<DescriptorPublicKey>::from_str(&format!("ct({}/*,elwpkh({}/*))", VIEW, master_xpub)).unwrap();
    let a = d.at_derivation_index(1).unwrap().address(&secp, params).unwrap().to_string();
    assert_eq!(a, "lq1qqf6690fpw2y00hv5a84zsydjgztg2089d5xnll4k4cstzn63uvgudd907qpvlvvwd5ym9gx7j0v46elf23kfxhmutc58z4k24");
    println!("upstream wildcard vector: OK");

    // The ranged multipath form itself.
    let ranged = format!("ct({}/<0;1>/*,elwpkh({}/<0;1>/*))", VIEW, XPUB);
    match ConfidentialDescriptor::<DescriptorPublicKey>::from_str(&ranged) {
        Err(e) => println!("ranged multipath: parse error: {}", e),
        Ok(d) => match d.at_derivation_index(0) {
            Err(e) => println!("ranged multipath: parses, at_derivation_index(0) error: {:?}", e),
            Ok(dd) => println!("ranged multipath: index 0 address {:?}", dd.address(&secp, params).map(|a| a.to_string())),
        },
    }

    // BIP 389 reading: the multipath descriptor is the two single-path descriptors.
    for branch in 0..2u32 {
        let s = format!("ct({}/{}/*,elwpkh({}/{}/*))", VIEW, branch, XPUB, branch);
        let d = ConfidentialDescriptor::<DescriptorPublicKey>::from_str(&s).unwrap();
        for index in 0..3u32 {
            let dd = d.at_derivation_index(index).unwrap();
            let a = dd.address(&secp, params).unwrap();
            let u = dd.unconfidential_address(params).unwrap();
            println!(
                "VECTOR branch={} index={} address={} unconfidential={} spk={} blinding_pubkey={}",
                branch,
                index,
                a,
                u,
                hex(a.script_pubkey().as_bytes()),
                hex(&a.blinding_pubkey.unwrap().serialize())
            );
        }
    }
}
